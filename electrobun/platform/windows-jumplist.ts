import { existsSync } from "node:fs"
import path from "node:path"
import { dlopen, linkSymbols, ptr, read, type Pointer } from "bun:ffi"

export type JumpListTask = {
  /** Подпись пункта в контекстном меню панели задач. */
  label: string
  /** Аргументы командной строки, с которыми запускается launcher.exe. */
  args: string
  /** Всплывающая подсказка; по умолчанию совпадает с label. */
  description?: string
}

// GUID'ы записаны в порядке байтов памяти (для первых трёх полей — little-endian).
const CLSID_DESTINATION_LIST = "f00cf177b53d6649b520b7c54fd35ed6"
const IID_CUSTOM_DESTINATION_LIST = "bfde3263b587704690c05e57b408a49e"
const CLSID_ENUMERABLE_OBJECT_COLLECTION = "c168342da736b643ac24d3f02fd9607a"
const IID_OBJECT_COLLECTION = "a4b132568ae30a40928ad4cd63230295"
const IID_OBJECT_ARRAY = "cd9dca922256ba4ba8055e9f541bd8c9"
const CLSID_SHELL_LINK = "0114020000000000c000000000000046"
const IID_SHELL_LINK_W = "f914020000000000c000000000000046"
const IID_PROPERTY_STORE = "eb8e6d88f28c46448d02cdba1dbdcf99"
const IID_PERSIST_FILE = "0b01000000000000c000000000000046"
const PKEY_APP_USER_MODEL_ID = "55284c9f799f394ba8d0e1d42de1d5f3"
const APP_USER_MODEL_ID_PROPERTY = 5
/** System.Title — именно это значение Windows показывает как имя задачи. */
const PKEY_TITLE = "e0859ff2f94f6810ab9108002b27b3d9"
const TITLE_PROPERTY = 2

const CLSCTX_INPROC_SERVER = 1
const COINIT_APARTMENTTHREADED = 2
const VT_LPWSTR = 31

function wide(value: string): Buffer {
  return Buffer.from(value + "\0", "utf16le")
}

/** Адрес метода из vtable COM-объекта (IUnknown занимает индексы 0..2). */
function methodPointer(object: Pointer, index: number): bigint {
  return BigInt(read.ptr(read.ptr(object), index * 8))
}

function release(object: Pointer | null): void {
  if (!object) return
  const lib = linkSymbols({
    release: { ptr: methodPointer(object, 2), args: ["ptr"], returns: "u32" },
  })
  try { lib.symbols.release(object) } finally { lib.close() }
}

function destinationListMethods(object: Pointer) {
  return linkSymbols({
    setAppId: { ptr: methodPointer(object, 3), args: ["ptr", "ptr"], returns: "i32" },
    beginList: { ptr: methodPointer(object, 4), args: ["ptr", "ptr", "ptr", "ptr"], returns: "i32" },
    addUserTasks: { ptr: methodPointer(object, 7), args: ["ptr", "ptr"], returns: "i32" },
    commitList: { ptr: methodPointer(object, 8), args: ["ptr"], returns: "i32" },
    abortList: { ptr: methodPointer(object, 11), args: ["ptr"], returns: "i32" },
  })
}

function objectCollectionMethods(object: Pointer) {
  return linkSymbols({
    // IObjectCollection наследует IObjectArray (GetCount=3, GetAt=4), поэтому AddObject=5.
    addObject: { ptr: methodPointer(object, 5), args: ["ptr", "ptr"], returns: "i32" },
  })
}

function shellLinkMethods(object: Pointer) {
  return linkSymbols({
    queryInterface: { ptr: methodPointer(object, 0), args: ["ptr", "ptr", "ptr"], returns: "i32" },
    setDescription: { ptr: methodPointer(object, 7), args: ["ptr", "ptr"], returns: "i32" },
    setWorkingDirectory: { ptr: methodPointer(object, 9), args: ["ptr", "ptr"], returns: "i32" },
    setArguments: { ptr: methodPointer(object, 11), args: ["ptr", "ptr"], returns: "i32" },
    setIconLocation: { ptr: methodPointer(object, 17), args: ["ptr", "ptr", "i32"], returns: "i32" },
    setPath: { ptr: methodPointer(object, 20), args: ["ptr", "ptr"], returns: "i32" },
  })
}

function propertyStoreMethods(object: Pointer) {
  return linkSymbols({
    setValue: { ptr: methodPointer(object, 6), args: ["ptr", "ptr", "ptr"], returns: "i32" },
    commit: { ptr: methodPointer(object, 7), args: ["ptr"], returns: "i32" },
  })
}

/** IPersistFile: IUnknown(0..2), GetClassID(3), IsDirty(4), Load(5), Save(6). */
function persistFileMethods(object: Pointer) {
  return linkSymbols({
    save: { ptr: methodPointer(object, 6), args: ["ptr", "ptr", "i32"], returns: "i32" },
  })
}

function assertOk(hr: number, operation: string): void {
  if (hr < 0) throw new Error(`${operation} failed: 0x${(hr >>> 0).toString(16)}`)
}

/**
 * Перестраивает список «Задачи» на иконке приложения в панели задач Windows.
 *
 * Каждая задача — IShellLink на launcher.exe с аргументами (`--open-tab`,
 * `--play-last`). Список регистрируется под AppUserModelID процесса,
 * поэтому пункты появляются и у закреплённой иконки, и у запущенного окна.
 * Функция ничего не делает вне Windows и в dev-сборке без launcher.exe.
 */
export function setWindowsJumpList(appId: string, tasks: JumpListTask[]): void {
  if (process.platform !== "win32" || tasks.length === 0) return
  const bin = path.dirname(process.execPath)
  const executable = path.join(bin, "launcher.exe")
  // В dev-режиме (bun вместо launcher.exe) задача вела бы в пустоту.
  if (!existsSync(executable)) return
  const icon = path.join(bin, "..", "Resources", "app.ico")
  const iconPath = existsSync(icon) ? icon : undefined

  const ole32 = dlopen("ole32.dll", {
    CoInitializeEx: { args: ["ptr", "u32"], returns: "i32" },
    CoCreateInstance: { args: ["ptr", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
  })
  let destination: Pointer | null = null
  let collection: Pointer | null = null
  try {
    // RPC_E_CHANGED_MODE означает, что поток уже в COM — для нас это нормально.
    ole32.symbols.CoInitializeEx(null, COINIT_APARTMENTTHREADED)

    const create = (clsid: string, iid: string): Pointer => {
      const out = Buffer.alloc(8)
      const hr = ole32.symbols.CoCreateInstance(
        ptr(Buffer.from(clsid, "hex")), null, CLSCTX_INPROC_SERVER,
        ptr(Buffer.from(iid, "hex")), ptr(out),
      )
      assertOk(hr, `CoCreateInstance(${clsid})`)
      const value = read.ptr(ptr(out)) as Pointer
      if (!value) throw new Error(`CoCreateInstance(${clsid}) returned null`)
      return value
    }

    destination = create(CLSID_DESTINATION_LIST, IID_CUSTOM_DESTINATION_LIST)
    const list = destinationListMethods(destination)
    try {
      const appIdWide = wide(appId)
      assertOk(list.symbols.setAppId(destination, ptr(appIdWide)), "ICustomDestinationList::SetAppID")

      const minimumSlots = Buffer.alloc(4)
      const removedOut = Buffer.alloc(8)
      assertOk(
        list.symbols.beginList(destination, ptr(minimumSlots), ptr(Buffer.from(IID_OBJECT_ARRAY, "hex")), ptr(removedOut)),
        "ICustomDestinationList::BeginList",
      )
      // BeginList возвращает удалённые пользователем пункты — их нужно освободить.
      release(read.ptr(ptr(removedOut)) as Pointer)

      collection = create(CLSID_ENUMERABLE_OBJECT_COLLECTION, IID_OBJECT_COLLECTION)
      const items = objectCollectionMethods(collection)
      try {
        for (const task of tasks) {
          const link = create(CLSID_SHELL_LINK, IID_SHELL_LINK_W)
          const shellLink = shellLinkMethods(link)
          try {
            const executableWide = wide(executable)
            assertOk(shellLink.symbols.setPath(link, ptr(executableWide)), "IShellLinkW::SetPath")
            const argumentsWide = wide(task.args)
            assertOk(shellLink.symbols.setArguments(link, ptr(argumentsWide)), "IShellLinkW::SetArguments")
            const descriptionWide = wide(task.description ?? task.label)
            assertOk(shellLink.symbols.setDescription(link, ptr(descriptionWide)), "IShellLinkW::SetDescription")
            if (iconPath) {
              const iconWide = wide(iconPath)
              assertOk(shellLink.symbols.setIconLocation(link, ptr(iconWide), 0), "IShellLinkW::SetIconLocation")
            }

            // System.Title задаёт подпись задачи, System.AppUserModel.ID — привязку к
            // иконке приложения. Без Title Windows покажет путь к exe.
            const storeOut = Buffer.alloc(8)
            if (shellLink.symbols.queryInterface(
              link, ptr(Buffer.from(IID_PROPERTY_STORE, "hex")), ptr(storeOut),
            ) >= 0) {
              const store = read.ptr(ptr(storeOut)) as Pointer
              if (store) {
                const propertyStore = propertyStoreMethods(store)
                try {
                  const setString = (keyHex: string, propertyId: number, text: string) => {
                    // PROPERTYKEY = GUID (16) + DWORD pid (4) = 20 байт.
                    const key = Buffer.alloc(20)
                    Buffer.from(keyHex, "hex").copy(key, 0)
                    key.writeUInt32LE(propertyId, 16)
                    const value = Buffer.alloc(24)
                    const textWide = wide(text)
                    value.writeUInt16LE(VT_LPWSTR, 0)
                    value.writeBigUInt64LE(BigInt(ptr(textWide)), 8)
                    assertOk(propertyStore.symbols.setValue(store, ptr(key), ptr(value)), "IPropertyStore::SetValue")
                  }
                  setString(PKEY_TITLE, TITLE_PROPERTY, task.label)
                  setString(PKEY_APP_USER_MODEL_ID, APP_USER_MODEL_ID_PROPERTY, appId)
                  assertOk(propertyStore.symbols.commit(store), "IPropertyStore::Commit")
                } finally {
                  propertyStore.close()
                  release(store)
                }
              }
            }

            assertOk(items.symbols.addObject(collection, link), "IObjectCollection::AddObject")
          } finally {
            shellLink.close()
            release(link)
          }
        }

        assertOk(list.symbols.addUserTasks(destination, collection), "ICustomDestinationList::AddUserTasks")
        assertOk(list.symbols.commitList(destination), "ICustomDestinationList::CommitList")
      } finally {
        items.close()
      }
    } finally {
      list.close()
    }
  } finally {
    release(collection)
    release(destination)
    ole32.close()
  }
}

export type WindowsShortcutSpec = {
  /** Куда сохранить `.lnk`. */
  path: string
  /** Исполняемый файл, на который указывает ярлык. */
  target: string
  /** Аргументы запуска. */
  args?: string
  /** Подпись во всплывающей подсказке. */
  description?: string
  /** Рабочий каталог. */
  workingDirectory?: string
  /** Файл иконки (`.ico`). */
  icon?: string
}

/**
 * Создаёт ярлык `.lnk` на рабочем столе через COM Shell Link.
 *
 * В отличие от Jump List, объект сохраняется на диск вызовом
 * `IPersistFile::Save`, а не добавляется в список задач панели задач.
 */
export function saveWindowsShortcut(spec: WindowsShortcutSpec): void {
  if (process.platform !== "win32") throw new Error("Windows shortcuts are supported on Windows only")
  const ole32 = dlopen("ole32.dll", {
    CoInitializeEx: { args: ["ptr", "u32"], returns: "i32" },
    CoCreateInstance: { args: ["ptr", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
  })
  let link: Pointer | null = null
  let persist: Pointer | null = null
  try {
    ole32.symbols.CoInitializeEx(null, COINIT_APARTMENTTHREADED)
    const created = Buffer.alloc(8)
    assertOk(ole32.symbols.CoCreateInstance(
      ptr(Buffer.from(CLSID_SHELL_LINK, "hex")), null, CLSCTX_INPROC_SERVER,
      ptr(Buffer.from(IID_SHELL_LINK_W, "hex")), ptr(created),
    ), "CoCreateInstance(ShellLink)")
    link = read.ptr(ptr(created)) as Pointer
    const shellLink = shellLinkMethods(link)
    try {
      assertOk(shellLink.symbols.setPath(link, ptr(wide(spec.target))), "IShellLinkW::SetPath")
      if (spec.args) assertOk(shellLink.symbols.setArguments(link, ptr(wide(spec.args))), "IShellLinkW::SetArguments")
      if (spec.description) assertOk(shellLink.symbols.setDescription(link, ptr(wide(spec.description))), "IShellLinkW::SetDescription")
      if (spec.workingDirectory) assertOk(shellLink.symbols.setWorkingDirectory(link, ptr(wide(spec.workingDirectory))), "IShellLinkW::SetWorkingDirectory")
      if (spec.icon) assertOk(shellLink.symbols.setIconLocation(link, ptr(wide(spec.icon)), 0), "IShellLinkW::SetIconLocation")

      const persisted = Buffer.alloc(8)
      assertOk(shellLink.symbols.queryInterface(link, ptr(Buffer.from(IID_PERSIST_FILE, "hex")), ptr(persisted)), "IShellLinkW::QueryInterface(IPersistFile)")
      persist = read.ptr(ptr(persisted)) as Pointer
      const file = persistFileMethods(persist)
      try {
        // fRemember = true: путь .lnk запоминается как текущий файл объекта.
        assertOk(file.symbols.save(persist, ptr(wide(spec.path)), 1), "IPersistFile::Save")
      } finally {
        file.close()
      }
    } finally {
      shellLink.close()
    }
  } finally {
    release(persist)
    release(link)
    ole32.close()
  }
}