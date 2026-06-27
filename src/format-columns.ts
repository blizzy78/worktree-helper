export function formatColumns(rows: string[][]) {
  if (rows.length === 0) {
    return ''
  }

  const columnWidths = collectColumnWidths(rows)

  return rows
    .map((row) =>
      row
        .map((cell, columnIndex) => {
          if (columnIndex === row.length - 1) {
            return cell
          }

          return cell.padEnd((columnWidths[columnIndex] ?? 0) + visiblePadding(cell))
        })
        .join('  '),
    )
    .join('\n')
}

function collectColumnWidths(rows: string[][]) {
  const columnCount = Math.max(...rows.map((row) => row.length))

  return Array.from({ length: columnCount }, (_, columnIndex) =>
    Math.max(...rows.map((row) => getVisibleLength(row[columnIndex] ?? ''))),
  )
}

function visiblePadding(value: string) {
  return value.length - getVisibleLength(value)
}

function getVisibleLength(value: string) {
  return stripAnsi(value).length
}

function stripAnsi(value: string) {
  let strippedValue = ''

  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) !== 27 || value[index + 1] !== '[') {
      strippedValue += value[index] ?? ''
      continue
    }

    index = skipAnsiSequence(value, index + 2)
  }

  return strippedValue
}

function skipAnsiSequence(value: string, startIndex: number) {
  let index = startIndex

  while (index < value.length) {
    const currentCharacter = value[index]

    if (currentCharacter === 'm') {
      return index
    }

    index += 1
  }

  return value.length
}
