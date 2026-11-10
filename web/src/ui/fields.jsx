// Поля форм — одні на весь EBox: підпис, підказка, помилка; текст, телефон, пароль, поле зі списком, перемикач,
// сегменти, блок налаштувань, пошук.
import { forwardRef, useId, useImperativeHandle, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { Select, Suggest } from "./Select.jsx";

// --- Поля ---
// id поля: заданий або згенерований (щоб підпис <label for> вів у поле)
const useFieldId = (id) => { const auto = useId(); return id || auto; };
export function Field({ label, error, hint, children, className = "", htmlFor }) {
  return (
    <div className={`field${error ? " field--invalid" : ""} ${className}`}>
      {label !== undefined && <label className="field__label" htmlFor={htmlFor}>{label}</label>}
      {children}
      {hint && <p className="field__hint">{hint}</p>}
      <p className="field__error">{error || ""}</p>
    </div>
  );
}
// Текстове поле з підписом і помилкою (як макрос forms.field); suggest — підказки під полем;
// end — кнопка всередині поля праворуч (поля артикула: <ScanButton> — сканувати камерою, лише телефон і планшет)
export function TextField({ label, error, hint, id, value, onChange, type = "text", className = "", fieldClass = "", suggest, end, ...rest }) {
  const fid = useFieldId(id);
  const input = suggest
    ? <Suggest className={`field__input ${className}`} id={fid} type={type} value={value} onChange={onChange} options={suggest} {...rest} />
    : <input className={`field__input ${className}`} id={fid} type={type} value={value ?? ""} onChange={(e) => onChange?.(e.target.value)} {...rest} />;
  return (
    <Field label={label} error={error} hint={hint} htmlFor={fid} className={fieldClass}>
      {end ? <div className="field-end">{input}{end}</div> : input}
    </Field>
  );
}
// Блок налаштувань: рамка з підписом; aside — кнопка праворуч від підпису
export function Setting({ title, aside, className = "", children, ...rest }) {
  return (
    <fieldset className={`setting ${className}`} {...rest}>
      <legend className={`setting__label${aside ? " setting__label--split" : ""}`}>
        {aside ? <><span>{title}</span>{aside}</> : title}
      </legend>
      {children}
    </fieldset>
  );
}
// Прізвище, ім'я, по батькові (реєстрація, профіль); bind — з useForm
export const NameFields = ({ bind, autoFocus }) => (
  <>
    <TextField label={t("auth.last_name")} autoComplete="family-name" autoFocus={autoFocus} {...bind("last_name")} />
    <div className="row">
      <TextField label={t("auth.first_name")} autoComplete="given-name" {...bind("first_name")} />
      <TextField label={t("auth.middle_name")} autoComplete="additional-name" {...bind("middle_name")} />
    </div>
  </>
);
// Телефон: «+38» попереду, за потреби — кнопка очищення
export function PhoneField({ label, id, error, value, onChange, onClear, ...rest }) {
  return (
    <Field label={label} htmlFor={id} error={error}>
      <div className="phone-field">
        <span className="phone-field__code">+38</span>
        <input className="phone-field__input" id={id} type="tel" inputMode="numeric" autoComplete="off" maxLength={13} placeholder="067 123 45 67"
          value={value} onChange={(e) => onChange(e.target.value)} {...rest} />
        {onClear && <button type="button" className="icon-btn field-btn phone-field__clear" aria-label={t("btn.close")} title={t("btn.close")} onClick={onClear}><span className="ms">close</span></button>}
      </div>
    </Field>
  );
}
// Поле + список в одному блоці (ціна + валюта, кількість + одиниця)
export function ComboField({ label, error, hint, moneyHint, id, value, onChange, select, inputProps = {} }) {
  const fid = useFieldId(id);
  return (
    <Field label={label} error={error} hint={hint} htmlFor={fid}>
      <div className="combo">
        <input className="combo__input" id={fid} value={value ?? ""} onChange={(e) => onChange?.(e.target.value)} {...inputProps} />
        <Select {...select} />
      </div>
      {moneyHint !== undefined && <p className="field__hint">{moneyHint}</p>}
    </Field>
  );
}
export function SelectField({ label, error, value, onChange, options, ariaLabel, disabled, placeholder, search, hint, wideTo }) {
  const fid = useFieldId();
  return (
    <Field label={label || undefined} error={error} htmlFor={fid} hint={hint}>
      <div className="combo combo--single">
        <Select id={fid} full value={value} onChange={onChange} options={options} ariaLabel={ariaLabel || label} disabled={disabled} placeholder={placeholder} search={search} wideTo={wideTo} />
      </div>
    </Field>
  );
}
// Пароль із кнопкою «око»
export const PasswordInput = forwardRef(function PasswordInput({ className = "field__input", ...rest }, outer) {
  const [show, setShow] = useState(false);
  const ref = useRef(null);
  useImperativeHandle(outer, () => ref.current, []);
  return (
    <span className="pw-field">
      <input ref={ref} className={className} type={show ? "text" : "password"} {...rest} />
      <button type="button" className="icon-btn field-btn pw-eye" aria-label={show ? "Сховати пароль" : "Показати пароль"} title={show ? "Сховати пароль" : "Показати пароль"}
        onClick={() => { setShow(!show); ref.current?.focus(); }}><span className="ms">{show ? "visibility_off" : "visibility"}</span></button>
    </span>
  );
});
export function PasswordField({ label, error, id, value, onChange, ...rest }) {
  const fid = useFieldId(id);
  return (
    <Field label={label} error={error} htmlFor={fid}>
      <PasswordInput id={fid} value={value ?? ""} onChange={(e) => onChange?.(e.target.value)} {...rest} />
    </Field>
  );
}
export function Switch({ checked, onChange, children, className = "", ...rest }) {
  return (
    <label className={`switch ${className}`}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange?.(e.target.checked)} {...rest} />
      <span className="switch__track"></span>
      {children !== undefined && <span>{children}</span>}
    </label>
  );
}
// Сегментований вибір: options = [{value, label, icon, disabled}] (недоступний варіант — блідий, не натискається)
export function Segmented({ name, value, onChange, options, className = "", ariaLabel, role = "radiogroup" }) {
  return (
    <div className={`segmented ${className}`} role={role} aria-label={ariaLabel}>
      {options.map((o) => (
        <label key={o.value} className="segmented__option" title={o.title}>
          <input type="radio" name={name} value={o.value} checked={String(value) === String(o.value)} onChange={() => onChange?.(o.value)}
            aria-label={o.aria} disabled={o.disabled} />
          <span>{o.icon && <span className="ms">{o.icon}</span>}{o.label}</span>
        </label>
      ))}
    </div>
  );
}

// Поле пошуку з лупою — одне на весь EBox (сторінки, списки, вікна, бічні вкладки)
// end — кнопка всередині поля праворуч (напр. «сканувати камерою»)
export function SearchInput({ as: Tag = "div", className = "", inputRef, placeholder, end, ...input }) {
  return (
    <Tag className={`search ${className}`}>
      <span className="ms search__icon" aria-hidden="true">search</span>
      <input ref={inputRef} className="search__input" type="search" autoComplete="off" spellCheck="false" placeholder={placeholder} aria-label={placeholder} {...input} />
      {end}
    </Tag>
  );
}
