/**
 * Размер окна Minecraft: пара целых сторон, которые принимает клиент.
 * Стороны хранятся и передаются как обычные числа; мусор в настройках
 * не должен ломать запуск, поэтому любое неверное значение отбрасывается
 * и заменяется размером по умолчанию.
 */
export interface GameResolution {
  width: number;
  height: number;
}

/** Пара сторон из настроек или из записи сборки. */
export interface GameResolutionInput {
  width?: unknown;
  height?: unknown;
}

/** Клиент читает размер как целое без знака, поэтому сторона — целое 1..65535. */
export const GAME_RESOLUTION_MIN = 1;
export const GAME_RESOLUTION_MAX = 65_535;

/** Размер, с которым клиент стартует, если ничего не выбрано. */
export const DEFAULT_GAME_RESOLUTION: GameResolution = { width: 854, height: 480 };

/**
 * Размер не задаётся: клиент берёт его из своих настроек (в полноэкранном
 * режиме — с экрана). Такой паре не соответствует ни один реальный размер.
 */
export const NO_GAME_RESOLUTION: GameResolution = { width: 0, height: 0 };

export function isGameResolutionDimension(value: unknown): value is number {
  return typeof value === "number"
    && Number.isInteger(value)
    && value >= GAME_RESOLUTION_MIN
    && value <= GAME_RESOLUTION_MAX;
}

/** Сторона из настроек: строка из БД или число; undefined, если она неверна. */
export function parseGameResolutionDimension(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const parsed = typeof value === "string" ? Number(value.trim()) : value;
  return isGameResolutionDimension(parsed) ? parsed : undefined;
}

/** Пара сторон; undefined, если хотя бы одна неверна — тогда решает следующее значение. */
export function toGameResolution(width: unknown, height: unknown): GameResolution | undefined {
  const parsedWidth = parseGameResolutionDimension(width);
  const parsedHeight = parseGameResolutionDimension(height);
  if (parsedWidth === undefined || parsedHeight === undefined) return undefined;
  return { width: parsedWidth, height: parsedHeight };
}

/**
 * Своя пара важнее общей, общая — важнее умолчания. Половина пары
 * не считается выбором: как только одна сторона не задана, берётся
 * следующее значение целиком.
 */
export function resolveGameResolution(
  override?: GameResolutionInput | null,
  fallback?: GameResolutionInput | null,
): GameResolution {
  return toGameResolution(override?.width, override?.height)
    ?? toGameResolution(fallback?.width, fallback?.height)
    ?? DEFAULT_GAME_RESOLUTION;
}

/**
 * Полноэкранный режим: своя настройка перекрывает общую. `undefined` значит
 * «режим не выбран» — тогда файл игры не трогают, и остаётся то, что в нём есть.
 */
export function resolveGameFullscreen(
  override?: boolean | null,
  fallback?: boolean | null,
): boolean | undefined {
  if (typeof override === "boolean") return override;
  if (typeof fallback === "boolean" && fallback) return true;
  return undefined;
}
