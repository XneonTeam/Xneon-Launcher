// Сравнение версий библиотек в формате Gradle/Maven.
//
// Секции разделяются сменой типа (цифры/текст), точками, дефисом и пробелом.
// Числовые секции сравниваются по длине после удаления ведущих нулей, затем
// лексикографически; текстовые — посимвольно по коду символа, затем по длине.
// Часть после `+` игнорируется.

type VersionSectionType = "null" | "numeric" | "textual" | "preRelease";

interface VersionSection {
  type: VersionSectionType;
  value: string;
}

function isDigit(char: string): boolean {
  return char >= "0" && char <= "9";
}

function parseVersionSections(input: string): VersionSection[] {
  const sections: VersionSection[] = [];
  const length = input.length;
  let index = 0;

  while (index < length) {
    let type: VersionSectionType = "textual";
    let value = "";
    const char = input[index]!;

    if (char === "+") break;

    if (char === "-" || char === " ") {
      value += char;
      index++;
      if (index < length && !isDigit(input[index]!)) {
        type = "preRelease";
      }
    } else if (isDigit(char)) {
      type = "numeric";
    }

    for (; index < length; index++) {
      const next = input[index]!;
      if (
        isDigit(next) !== (type === "numeric")
        || (next === " " && type === "numeric")
        || (next === "-" && type !== "preRelease")
        || next === "+"
      ) {
        break;
      }
      value += next;
    }

    if (value.length > 0) {
      if (type === "numeric") {
        let start = 0;
        while (start < value.length && value[start] === "0") start++;
        value = value.slice(start);
      }
      if (value.length > 0) {
        sections.push({ type, value });
      }
    }
  }

  return sections;
}

const NULL_SECTION: VersionSection = { type: "null", value: "" };

function compareSections(a: VersionSection, b: VersionSection): number {
  if (a.type === "numeric" && b.type === "numeric") {
    if (a.value.length !== b.value.length) return a.value.length < b.value.length ? -1 : 1;
    if (a.value === b.value) return 0;
    return a.value < b.value ? -1 : 1;
  }
  if (a.type === "null") {
    return b.type === "preRelease" ? 1 : -1;
  }
  if (b.type === "null") {
    return a.type === "preRelease" ? -1 : 1;
  }

  const minLength = Math.min(a.value.length, b.value.length);
  for (let index = 0; index < minLength; index++) {
    const ca = a.value.charCodeAt(index);
    const cb = b.value.charCodeAt(index);
    if (ca !== cb) return ca < cb ? -1 : 1;
  }
  if (a.value.length === b.value.length) return 0;
  return a.value.length < b.value.length ? -1 : 1;
}

/** Сравнивает две версии: -1 если a < b, 0 если равны, 1 если a > b. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersionSections(a);
  const right = parseVersionSections(b);
  const size = Math.max(left.length, right.length);

  for (let index = 0; index < size; index++) {
    const cmp = compareSections(left[index] ?? NULL_SECTION, right[index] ?? NULL_SECTION);
    if (cmp !== 0) return cmp;
  }
  return 0;
}
