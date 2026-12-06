import fs from "node:fs/promises"
import path from "node:path"
import {assetBase,protocol} from "../../platform/assets"
import {getDefaultLauncherDataRoot} from "../profile-path"
import {normalizeContentIconBytes} from "./content-icon"
import {BoundedCache} from "../../../lib/bounded-cache"

const namespace="xnl-content-icon"
/**
 * Кэш «data URL → файл» на 2048 записей: паки на 1000+ модов не должны
 * заново декодировать и переписывать иконки при повторном скане.
 * Запись занимает ~100 байт, бюджет памяти остаётся ограниченным.
 */
const filenames=new BoundedCache<string,string>({capacity:2048,ttlMs:5*60_000})
const pending=new Map<string,Promise<string>>()
let registered=false
let directoryReady:Promise<void>|undefined
let pruning:Promise<void>|undefined
let prunedAt=0
const PRUNE_INTERVAL_MS=10*60_000
/**
 * Один файл не должен превращаться в мегабайтную строку на границе IPC.
 * Ограничение совпадает с бюджетом записи: всё, что больше, в UI не уходит.
 */
const MAX_PUBLIC_ICON_LENGTH=8*1024*1024
/**
 * Неиспользуемые файлы удаляются только после долгого простоя: сборка,
 * открытая через неделю, всё ещё должна найти свою иконку.
 */
export const CONTENT_ICON_SWEEP_GRACE_MS=14*24*60*60_000
// Превью привязано к профилю, а не к переносимому каталогу инстансов.
const directory=()=>path.join(getDefaultLauncherDataRoot(),"cache","content-icons")
/** Каталог создаётся один раз за процесс: mkdir на каждую иконку — лишний syscall. */
const ensureDirectory=()=>directoryReady??=(async()=>{await fs.mkdir(directory(),{recursive:true})})()
const filePattern=/^[a-f0-9]{64}\.(png|jpeg|gif|webp|bmp|ico|svg)$/
/**
 * Компактная ссылка вместо base64 в JSON сборки: файл уже лежит в
 * `<data>/cache/content-icons`, а в SQLite остаётся только имя по SHA-256.
 * Старые записи с `data:` читаются и конвертируются при следующем сохранении
 * (и фоновой миграцией), поэтому формат совместим в обе стороны.
 */
const markerPattern=/^xnl-icon:([a-f0-9]{64}\.(png|jpeg|gif|webp|bmp|ico|svg))$/
const dataUrlPattern=/^data:image\/(png|jpeg|gif|webp|bmp|x-icon|svg\+xml);base64,/
const mimeByExtension:Record<string,string>={png:"image/png",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",bmp:"image/bmp",ico:"image/x-icon",svg:"image/svg+xml"}

export function isStoredContentIcon(icon:string):boolean{
  return markerPattern.test(icon)
}
function markerFile(icon:string):string|null{
  const match=icon.match(markerPattern)
  return match?match[1]:null
}
function ownedFile(icon:string):string|null{
  const marker=markerFile(icon)
  if(marker)return marker
  try{
    const url=new URL(icon)
    if(url.protocol!=="http:"||url.hostname!=="127.0.0.1")return null
    const match=url.pathname.match(/^\/[a-f0-9]{48}\/xnl-content-icon\/([^/]+)$/)
    return match&&filePattern.test(match[1])?match[1]:null
  }catch{return null}
}
function register(){
  if(registered)return
  registered=true
  protocol.handle(namespace,async request=>{
    const file=new URL(request.url).hostname
    if(!filePattern.test(file))return new Response(null,{status:404})
    const target=path.join(directory(),file)
    const stat=await fs.lstat(target).catch(()=>null)
    if(!stat?.isFile()||stat.isSymbolicLink())return new Response(null,{status:404})
    const data=Bun.file(target)
    if(!(await data.exists()))return new Response(null,{status:404})
    const extension=file.split(".").at(-1)
    const subtype=extension==="svg"?"svg+xml":extension==="ico"?"x-icon":extension
    return new Response(data,{headers:{"Content-Type":`image/${subtype}`,"Cache-Control":"private, max-age=31536000, immutable","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox"}})
  })
}
/**
 * Диск — единственный источник иконок, поэтому файлы удаляет только
 * mark-and-sweep по ссылкам из БД ({@link sweepContentIcons}). Здесь убираем
 * незавершённые `.tmp` от прерванной записи.
 */
function pruneDisk(){
  if(Date.now()-prunedAt<PRUNE_INTERVAL_MS)return Promise.resolve()
  return pruning??=(async()=>{
    for(const file of await fs.readdir(directory()).catch(()=>[])){
      if(!file.endsWith(".tmp"))continue
      await fs.rm(path.join(directory(),file),{force:true}).catch(()=>{})
    }
    prunedAt=Date.now()
  })().finally(()=>{pruning=undefined})
}
/**
 * Mark-and-sweep неиспользуемых файлов. Список ссылок приходит из БД (сборки,
 * ресурсы, настройки), а не из памяти: после перезапуска память пуста, файлы
 * при этом должны остаться. Свежие файлы не трогаем даже без ссылки — их мог
 * только что записать скан, который ещё не сохранил сборку.
 */
export async function sweepContentIcons(referenced:Iterable<string>,now=Date.now()):Promise<number>{
  const keep=new Set(referenced)
  const dir=directory()
  const files=await fs.readdir(dir).catch(()=>[] as string[])
  let removed=0
  for(const file of files){
    if(!filePattern.test(file)||keep.has(file))continue
    const target=path.join(dir,file)
    const stat=await fs.lstat(target).catch(()=>null)
    if(!stat?.isFile()||stat.isSymbolicLink())continue
    if(now-stat.mtimeMs<CONTENT_ICON_SWEEP_GRACE_MS)continue
    await fs.rm(target,{force:true}).catch(()=>{})
    removed++
  }
  // Кэш «data URL → файл» не должен пережить удаление файла.
  if(removed>0)filenames.clear()
  return removed
}
function hashBytes(bytes:Uint8Array):string{
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
}
/**
 * Атомарная запись уже нормализованных байтов: имя файла — их SHA-256, поэтому
 * одинаковая картинка из разных архивов и повторная запись не создают копий.
 */
async function writeIconFile(filename:string,bytes:Uint8Array):Promise<void>{
  await ensureDirectory()
  const file=path.join(directory(),filename)
  const stat=await fs.lstat(file).catch(()=>null)
  if(stat?.isFile()&&!stat.isSymbolicLink()&&stat.size===bytes.length)return
  const temporary=file+"."+crypto.randomUUID()+".tmp"
  try{
    await fs.writeFile(temporary,bytes,{flag:"wx"})
    await fs.rename(temporary,file)
  }catch(error){
    // Уборка только при сбое: после rename временного файла уже нет.
    await fs.rm(temporary,{force:true}).catch(()=>{})
    throw error
  }
}
/**
 * Сырые байты иконки → имя файла. Хеш исходника до нормализации дедуплицирует
 * одинаковые картинки ещё до декодирования, а хеш нормализованных байтов
 * остаётся адресом файла (совместим с прежним хранилищем).
 */
async function writeIconBytes(bytes:Uint8Array,mimeType:string):Promise<string>{
  if(bytes.length>MAX_PUBLIC_ICON_LENGTH)throw new Error("Content image exceeds preview budget")
  const key="bytes:"+hashBytes(bytes)
  const cached=filenames.get(key)
  if(cached)return cached
  let task=pending.get(key)
  if(!task){
    task=(async()=>{
      const normalized=await normalizeContentIconBytes(bytes,mimeType)
      const filename=hashBytes(normalized.bytes)+"."+normalized.extension
      await writeIconFile(filename,normalized.bytes)
      filenames.set(key,filename)
      return filename
    })().finally(()=>pending.delete(key))
    pending.set(key,task)
  }
  return task
}
function mimeFromDataUrl(subtype:string):string{
  return subtype==="svg+xml"?"image/svg+xml":subtype==="x-icon"?"image/x-icon":`image/${subtype}`
}
/** Старый data URL декодируется ровно один раз; дальше работает байтовый путь. */
async function writeDataIcon(icon:string):Promise<string>{
  const match=icon.match(/^data:image\/(png|jpeg|gif|webp|bmp|x-icon|svg\+xml);base64,([\s\S]*)$/)
  if(!match)throw new Error("Unsupported content icon data URL")
  if(match[2].length>MAX_PUBLIC_ICON_LENGTH)throw new Error("Content image exceeds preview budget")
  return writeIconBytes(Buffer.from(match[2],"base64"),mimeFromDataUrl(match[1]))
}
async function publicIcon(icon:string):Promise<string>{
  register()
  await pruneDisk()
  const owned=ownedFile(icon)
  if(owned)return assetBase()+namespace+"/"+owned
  // Мегабайтная data-строка не должна попасть в IPC даже при ошибке записи.
  if(icon.length>MAX_PUBLIC_ICON_LENGTH)return ""
  if(!dataUrlPattern.test(icon))return icon
  return assetBase()+namespace+"/"+await writeDataIcon(icon)
}
async function storedIcon(icon:string):Promise<string>{
  const owned=ownedFile(icon)
  if(owned)return "xnl-icon:"+owned
  if(!dataUrlPattern.test(icon))return icon
  return "xnl-icon:"+await writeDataIcon(icon)
}
/**
 * Переносимый вид для экспорта, Share и облака: marker/session URL читаются
 * с диска и снова становятся data URL. Локальное имя файла в чужой сборке
 * не разрешилось бы, поэтому отсутствующий файл даёт пустую строку.
 */
export async function embeddedContentIcon(icon:string):Promise<string>{
  const file=ownedFile(icon)
  if(!file)return icon
  const target=path.join(directory(),file)
  const stat=await fs.lstat(target).catch(()=>null)
  if(!stat?.isFile()||stat.isSymbolicLink()||stat.size>MAX_PUBLIC_ICON_LENGTH)return ""
  const bytes=await fs.readFile(target)
  const extension=file.split(".").at(-1)!
  return `data:${mimeByExtension[extension]??"application/octet-stream"};base64,${bytes.toString("base64")}`
}
function convertIcon(convert:(icon:string)=>Promise<string>,source:string):Promise<string>{
  return convert(source).catch(error=>{
    // Ошибка дискового кеша не должна скрывать содержимое сборки.
    // Для wire-формата лучше отсутствующая иконка, чем мегабайты base64;
    // обратное преобразование при сохранении, напротив, не теряет данные.
    if(convert===publicIcon)return ""
    throw error
  })
}
async function mapIcons<T extends object>(content:T|null,convert:(icon:string)=>Promise<string>):Promise<T|null>{
  if(!content)return content
  let result=content
  for(const key of ["mods","resourcepacks","shaders"] as const){
    const rows=(content as Record<string,unknown>)[key]
    if(!Array.isArray(rows))continue
    const next=rows.slice()
    let changed=false
    // Параллелим не больше четырёх записей: нативная нормализация не держит
    // JS-кучу, но исходные буферы пачки всё равно должны освобождаться.
    const inFlight:Promise<void>[]=[]
    for(let index=0;index<rows.length;index++){
      const item=rows[index]
      if(!item||typeof item!=="object"||typeof (item as {icon_url?:unknown}).icon_url!=="string")continue
      const source=(item as {icon_url:string}).icon_url
      inFlight.push((async()=>{
        const icon=await convertIcon(convert,source)
        if(icon===source)return
        changed=true
        next[index]={...(item as Record<string,unknown>),icon_url:icon}
      })())
      if(inFlight.length>=4)await Promise.all(inFlight.splice(0))
    }
    await Promise.all(inFlight)
    if(changed)result={...result,[key]:next}
  }
  // Иконка самой сборки: та же граница, иначе session URL попал бы в SQLite,
  // а marker — в переносимый экспорт.
  for(const key of ["icon","coverImage"] as const){
    const value=(content as Record<string,unknown>)[key]
    if(typeof value!=="string"||!value)continue
    const icon=await convertIcon(convert,value)
    if(icon!==value)result={...result,[key]:icon}
  }
  return result
}
/** Только wire/UI: картинки не встраиваются в выполняемые IPC-скрипты. */
export const publicContentIcons=<T extends object>(content:T|null)=>mapIcons(content,publicIcon)
/** SQLite/экспорт остаются переносимыми; session URL не записывается в сборку. */
export const storedContentIcons=<T extends object>(content:T|null)=>mapIcons(content,storedIcon)
/** Одна иконка в формате, пригодном для `<img src>` (используется update-checker). */
export const publicContentIcon=publicIcon
/** Одна иконка в компактном переносимом формате для записи в БД. */
export const storeContentIcon=storedIcon
/** Сырые байты из worker: нормализация и запись без base64 на границе потока. */
export async function storeContentIconBytes(bytes:Uint8Array,mimeType:string):Promise<string>{
  return "xnl-icon:"+await writeIconBytes(bytes,mimeType)
}
