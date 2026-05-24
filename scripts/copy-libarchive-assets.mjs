import { access, copyFile, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(scriptDir, '..')
const sourceDir = path.join(projectRoot, 'node_modules', 'libarchive.js', 'dist')
const targetDir = path.join(projectRoot, 'public', 'libarchive.js', 'dist')
const requiredFiles = ['libarchive.js', 'worker-bundle.js', 'libarchive.wasm']

async function ensureSourceFile(fileName) {
  const sourceFile = path.join(sourceDir, fileName)

  try {
    const fileStat = await stat(sourceFile)
    if (!fileStat.isFile()) {
      throw new Error(`${sourceFile} is not a file`)
    }
  } catch (error) {
    throw new Error(
      `Missing libarchive asset "${fileName}". Run "npm install" before starting dev or build.\n${error.message}`,
    )
  }
}

async function copyLibarchiveAssets() {
  await access(sourceDir)
  await mkdir(targetDir, { recursive: true })

  for (const fileName of requiredFiles) {
    await ensureSourceFile(fileName)
    await copyFile(path.join(sourceDir, fileName), path.join(targetDir, fileName))
  }

  console.log(`Copied libarchive assets to ${path.relative(projectRoot, targetDir)}`)
}

copyLibarchiveAssets().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
