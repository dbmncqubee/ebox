/**
 * Код входу на номер телефону.
 *
 * ЗАГЛУШКА: справжніх SMS немає — «надсилаємо» нічого, приймаємо лише код 111111.
 * Щоб підключити SMS-сервіс (TurboSMS, Vodafone, Twilio…): у sendCode згенерувати випадковий код, зберегти його
 * (хеш + термін 10 хв) і відправити через сервіс; у checkCode — порівняти з збереженим. Решта магазину не зміниться.
 */
export const STUB_CODE = '111111'

export async function sendCode(phone) {
  void phone
  return { ok: true }
}

export async function checkCode(phone, code) {
  void phone
  return String(code ?? '').replace(/\D/g, '') === STUB_CODE
}
