import { useContext } from 'react'
import { CreatePlaceContext } from '@/lib/create-place-context'

/** Функція, що відкриває вікно «Створення магазину» / «Створення складу»: openCreate(kind). */
export function useCreatePlace() {
  return useContext(CreatePlaceContext)
}
