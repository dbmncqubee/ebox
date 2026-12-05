import { useSyncExternalStore } from 'react'

/**
 * Фонові завдання (рішення власника 2026-12-04: «загрузка продолжится в фоне… нужно где-то индикатор фоновых задач»):
 * довгі дії, що тривають і після того, як вікно закрили (завантаження товарів з Excel). Поки є хоч одне — у лівій панелі
 * поруч із пошуком (на телефоні — у шапці) кнопка фонової роботи крутиться й показує число завдань (ActivityButton); натиснули —
 * список: назва, що зараз робиться, смуга поступу.
 *
 *   const task = startTask({ kind: 'excel', title: 'Завантаження з Excel', detail: '…' })
 *   task.update({ detail: 'Товари 200 з 6 936', progress: 0.03 })   // progress 0…1
 *   task.finish()
 */
let tasks = []
const listeners = new Set()
const emit = () => listeners.forEach((listener) => listener())
let counter = 0

export const subscribeTasks = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getTasks = () => tasks

export function startTask({ kind = '', title, detail = '' }) {
  const id = ++counter
  tasks = [...tasks, { id, kind, title, detail, progress: 0 }]
  emit()
  return {
    id,
    update: (patch) => {
      tasks = tasks.map((t) => (t.id === id ? { ...t, ...patch } : t))
      emit()
    },
    finish: () => {
      tasks = tasks.filter((t) => t.id !== id)
      emit()
    },
  }
}

export function useBackgroundTasks() {
  return useSyncExternalStore(subscribeTasks, getTasks, getTasks)
}

// сайт: закривають вкладку посеред завантаження — браузер перепитує (інакше решта товарів не збережеться). У програмі для
// Windows — ні: там така заборона мовчки не дала б закрити вікно
if (typeof window !== 'undefined' && !window.ebox?.desktop) {
  window.addEventListener('beforeunload', (event) => {
    if (!tasks.length) return
    event.preventDefault()
    event.returnValue = ''
  })
}
