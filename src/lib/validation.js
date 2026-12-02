import { z } from 'zod'

// Буквы: латиница, кириллица (включая ё, і, ї, є, ґ), дефис, апостроф (' ’ ʼ).
const NAME_PATTERN = /^[A-Za-zА-Яа-яЁёІіЇїЄєҐґ'’ʼ-]+$/
const NAME_MAX = 50
const NAME_PATTERN_MESSAGE = 'Лише літери, дефіс та апостроф'
const NAME_MAX_MESSAGE = `Не більше ${NAME_MAX} символів`

function nameField(requiredMessage) {
  return z
    .string()
    .trim()
    .min(1, requiredMessage)
    .max(NAME_MAX, NAME_MAX_MESSAGE)
    .regex(NAME_PATTERN, NAME_PATTERN_MESSAGE)
}

const emailField = z
  .string()
  .trim()
  .min(1, 'Введіть електронну пошту')
  .email('Неправильний формат пошти, наприклад: name@example.com')

const nameFields = {
  lastName: nameField('Введіть прізвище'),
  firstName: nameField('Введіть ім’я'),
  middleName: z
    .string()
    .trim()
    .max(NAME_MAX, NAME_MAX_MESSAGE)
    // необязательное поле: пустое значение допустимо
    .refine((value) => value === '' || NAME_PATTERN.test(value), NAME_PATTERN_MESSAGE),
}

const newPasswordField = z
  .string()
  .min(1, 'Введіть пароль')
  .min(8, 'Щонайменше 8 символів')
  .regex(/\p{L}/u, 'Додайте хоча б одну літеру')
  .regex(/\d/, 'Додайте хоча б одну цифру')

export const registerSchema = z
  .object({
    ...nameFields,
    email: emailField,
    password: newPasswordField,
    confirmPassword: z.string().min(1, 'Повторіть пароль'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Паролі не збігаються',
    path: ['confirmPassword'],
    // проверяем совпадение, даже если другие поля формы ещё с ошибками
    when: ({ value }) =>
      typeof value?.password === 'string' && typeof value?.confirmPassword === 'string',
  })

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Введіть пароль'),
})

/** Налаштування → «Профіль»: ім’я та пошта. */
export const profileSchema = z.object({ ...nameFields, email: emailField })

/** Налаштування → «Безпека»: зміна пароля. */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Введіть поточний пароль'),
    newPassword: newPasswordField,
    confirmPassword: z.string().min(1, 'Повторіть новий пароль'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Паролі не збігаються',
    path: ['confirmPassword'],
    when: ({ value }) =>
      typeof value?.newPassword === 'string' && typeof value?.confirmPassword === 'string',
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: 'Новий пароль має відрізнятися від поточного',
    path: ['newPassword'],
    when: ({ value }) =>
      typeof value?.newPassword === 'string' && typeof value?.currentPassword === 'string',
  })

/** Підтвердження дії паролем (вихід з пристрою). */
export const passwordConfirmSchema = z.object({
  password: z.string().min(1, 'Введіть пароль'),
})

/** «Новий працівник» (components/networks/staff-controls.jsx): ПІБ і пошта людини — їх вписує власник. */
export const staffInviteSchema = z.object({ ...nameFields, email: emailField })

/** Працівник за посиланням створює пароль (pages/join-page.jsx). */
export const createPasswordSchema = z
  .object({
    password: newPasswordField,
    confirmPassword: z.string().min(1, 'Повторіть пароль'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Паролі не збігаються',
    path: ['confirmPassword'],
    when: ({ value }) => typeof value?.password === 'string' && typeof value?.confirmPassword === 'string',
  })
