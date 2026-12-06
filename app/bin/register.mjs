#!/usr/bin/env node
// Runs the TypeScript entry point through tsx, which is installed with the app (`npm install`).
import { tsImport } from 'tsx/esm/api'

await tsImport('../src/client-main.ts', import.meta.url)
