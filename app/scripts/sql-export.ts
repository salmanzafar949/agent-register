// Developer tool, until the server (a later part) exists. Writes a project of a SQLite database out as a
// .register/ folder, through DiskFiles.
//
//   npm run sql:export -- <sqlite file> <project id> <folder>
//
// The folder must be new or empty.
import fs from 'node:fs'
import { openDb } from '../src/sql/open'
import { exportToFolder } from '../src/sql/transfer'

const [file, project, folder] = process.argv.slice(2)
if (!file || !project || !folder || process.argv.length > 5) {
  console.error('usage: npm run sql:export -- <sqlite file> <project id> <folder>')
  process.exit(2)
}
if (!fs.existsSync(file)) {
  console.error(`${file} does not exist`)
  process.exit(1)
}
const db = await openDb(file)
try {
  const n = await exportToFolder(db, project, folder)
  console.log(`exported ${n} files from project ${project} in ${file} to ${folder}`)
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
} finally {
  await db.close()
}
