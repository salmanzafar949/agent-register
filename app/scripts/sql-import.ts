// Developer tool, until the server (a later part) exists. Copies a .register/ folder into a SQLite database
// through SqlFiles, so that a register stored as rows can be tried by hand.
//
//   npm run sql:import -- <register folder> <sqlite file> <project id>
//
// The project must be new. The database file is made if it is missing, and its schema brought up to date.
import { openDb } from '../src/sql/open'
import { importFolder } from '../src/sql/transfer'

const [folder, file, project] = process.argv.slice(2)
if (!folder || !file || !project || process.argv.length > 5) {
  console.error('usage: npm run sql:import -- <register folder> <sqlite file> <project id>')
  process.exit(2)
}
const db = await openDb(file)
try {
  const n = await importFolder(db, project, folder)
  console.log(`imported ${n} files from ${folder} into project ${project} in ${file}`)
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
} finally {
  await db.close()
}
