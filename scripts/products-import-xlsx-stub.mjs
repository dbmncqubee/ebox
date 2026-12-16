// Заміна src/lib/xlsx-file.js для scripts/products-import-selftest.mjs: те саме читання таблиць (lib/xlsx-core), без фонового потоку.
import * as XLSX from 'xlsx'
import { sheetRows } from '../src/lib/xlsx-core.js'

export const abortError = () => Object.assign(new Error('Скасовано'), { name: 'AbortError' })

async function csvText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '')
  } catch {
    return new TextDecoder('windows-1251').decode(bytes)
  }
}

export async function readSheetRows(file) {
  const csv = /\.csv$/i.test(file.name)
  return sheetRows(XLSX, csv ? { csv: await csvText(file) } : { buffer: await file.arrayBuffer() })
}
// останнє «вивантаження» — щоб перевірка бачила рядки таблиці
export const saved = { table: null, file: null }
export const writeXlsx = async (table) => {
  saved.table = table
  return new Uint8Array()
}
export const saveXlsx = async (table) => {
  saved.table = table
}
export const download = (file) => {
  saved.file = file
}
