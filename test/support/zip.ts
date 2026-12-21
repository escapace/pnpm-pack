import { execa } from 'execa'

export async function listZipEntries(pathArchive: string) {
  const { stdout } = await execa('unzip', ['-l', pathArchive])

  // unzip -l output format:
  //   Length      Date    Time    Name
  //   ---------  ---------- -----   ----
  //        1234  2024-01-01 00:00   path/to/file
  //   ---------                     -------
  //        5678                     N files
  const lines = stdout.split('\n')

  return lines
    .filter((line) => {
      const trimmed = line.trim()

      return (
        trimmed.length > 0 &&
        !trimmed.startsWith('Archive:') &&
        !trimmed.startsWith('Length') &&
        !trimmed.startsWith('-') &&
        /^\d/.test(trimmed)
      )
    })
    .map((line) => {
      // Extract the filename after the time field (HH:MM)
      const columns = line.trim().split(/\s+/)
      // Format: Length Date Time Name
      return columns.length >= 4 ? columns.slice(3).join(' ') : ''
    })
    .filter((value) => value.length > 0)
}
