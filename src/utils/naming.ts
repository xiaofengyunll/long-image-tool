const nameCollator = new Intl.Collator('zh-CN', {
  numeric: true,
  sensitivity: 'base',
})

const numericPrefixPattern = /^\s*(\d+)(?=$|[\s、._-])/
const removablePrefixPattern = /^\s*\d+(?:\s*[、._-]\s*|\s+)/

export interface SortableName {
  rawName: string
  prefixNumber: number | null
  normalizedName: string
}

export function parseSortableName(name: string): SortableName {
  const trimmedName = name.trim()
  const prefixMatch = trimmedName.match(numericPrefixPattern)

  return {
    rawName: name,
    prefixNumber: prefixMatch ? Number.parseInt(prefixMatch[1], 10) : null,
    normalizedName: trimmedName,
  }
}

export function cleanModuleTitle(sourceName: string) {
  const cleanedTitle = sourceName.replace(removablePrefixPattern, '').trim()
  return cleanedTitle || sourceName.trim()
}

export function compareSortableNames(firstName: string, secondName: string) {
  const first = parseSortableName(firstName)
  const second = parseSortableName(secondName)

  if (first.prefixNumber !== null && second.prefixNumber !== null && first.prefixNumber !== second.prefixNumber) {
    return first.prefixNumber - second.prefixNumber
  }

  if (first.prefixNumber !== null && second.prefixNumber === null) {
    return -1
  }

  if (first.prefixNumber === null && second.prefixNumber !== null) {
    return 1
  }

  return nameCollator.compare(first.normalizedName, second.normalizedName)
}
