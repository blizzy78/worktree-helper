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
  return value.replace(/\u001B\[[0-9;]*m/gu, '')
}
