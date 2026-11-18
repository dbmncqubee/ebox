import { Component } from 'react'

/**
 * Ловит ошибки отрисовки внутри себя, чтобы сломанная часть не гасила весь экран
 * (например, ошибка страницы не убирает левую панель).
 * fallback — что показать вместо упавшей части: элемент или функция (reset) => элемент.
 */
export class ErrorBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('Помилка відображення:', error, info?.componentStack)
  }

  reset = () => this.setState({ error: null })

  render() {
    if (!this.state.error) return this.props.children
    const { fallback } = this.props
    return typeof fallback === 'function' ? fallback(this.reset) : (fallback ?? null)
  }
}
