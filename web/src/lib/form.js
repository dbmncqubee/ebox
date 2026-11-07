// Стан форми: f — значення полів, set("поле")(значення), errors — помилки з сервера {поле: [текст]}, err("поле") — перша з них
import { useCallback, useState } from "react";

export function useForm(initial) {
  const [f, setF] = useState(initial);
  const [errors, setErrors] = useState({});
  const set = useCallback((k) => (v) => setF((x) => ({ ...x, [k]: v })), []);
  const err = (k) => errors?.[k]?.[0] || "";
  // value + onChange + error одного поля: <TextField {...bind("name")} />
  const bind = (k) => ({ value: f[k], onChange: set(k), error: err(k) });
  return { f, setF, set, errors, setErrors, err, bind };
}
