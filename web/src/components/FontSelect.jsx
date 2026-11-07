// Вибір шрифту — однаковий у вікнах «Вигляд таблиці товарів», конструкторі етикеток і конструкторі чека:
// випадний список із пошуком, кожен шрифт показано ним самим; праворуч — який він (з засічками, моноширинний, системний).
import { useEffect } from "react";
import { t } from "../lib/i18n.js";
import { Select } from "../ui/index.js";
import { FONTS, fontStack } from "@shared/fonts.js";
import { loadAllFonts } from "../lib/fonts.js";

export function FontSelect({ value, onChange, id, disabled }) {
  useEffect(() => { loadAllFonts(); }, []);       // щоб кожен пункт показати його шрифтом
  const options = FONTS.map((f) => ({ value: f.name, label: f.name, font: fontStack(f.name),
    sub: f.system ? t("font.system") : f.kind === "sans" ? "" : t(`font.kind_${f.kind}`) }));
  return (
    <div className="combo combo--single" data-font-select>
      <Select id={id} value={value} onChange={onChange} options={options} ariaLabel={t("font.title")} full search disabled={disabled} />
    </div>
  );
}
