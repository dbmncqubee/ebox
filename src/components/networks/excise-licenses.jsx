import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Apple,
  Cigarette,
  Droplet,
  Ellipsis,
  Loader2,
  Plus,
  Trash2,
  Wine,
} from "lucide-react";

import { ConfirmDeleteButton } from "@/components/confirm-delete-button";
import { FormField } from "@/components/form-field";
import { SummaryList, SummaryRow } from "@/components/summary";
import { HeaderAction } from "@/components/networks/settings-header";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  LICENSE_KINDS,
  LICENSE_ORDER,
  deleteLicense,
  licenseLine,
  licensesOf,
  saveLicense,
} from "@/lib/licenses";
import { pointPartPath } from "@/lib/routes";

export const LICENSE_ICONS = {
  alcohol: Wine,
  cider: Apple,
  tobacco: Cigarette,
  liquids: Droplet,
};

/** Стан рядка «Підакцизні товари» на сторінці магазину: «Алкоголь, тютюн» / «Ліцензій немає». */
export function licensesStatus(store) {
  const list = licensesOf(store);
  if (!list.length) return "Ліцензій немає — алкоголь і тютюн не пробиваються";
  const kinds = LICENSE_ORDER.filter((k) => list.some((l) => l.kind === k)).map(
    (k) => LICENSE_KINDS[k].label.toLowerCase(),
  );
  const text = kinds.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const subPath = (network, store, sub) =>
  `${pointPartPath(network.id, "stores", store.id, "excise")}/${sub}`;

/**
 * «Підакцизні товари» магазину — список ліцензій (власник 2026-12-09, варіант B): рядок «вид · № · з дати» веде на сторінку
 * ліцензії; «Додати ліцензію» — угорі праворуч. Без ліцензії потрібного виду каса цей товар не пробиває.
 */
export function ExciseLicensesSection({ network, store, canEdit }) {
  const list = licensesOf(store);
  return (
    <div className="flex flex-col gap-3">
      {list.length > 0 ? (
        <SummaryList label="Ліцензії магазину">
          {LICENSE_ORDER.flatMap((kind) =>
            list.filter((l) => l.kind === kind),
          ).map((l) => (
            <SummaryRow
              key={l.id}
              icon={LICENSE_ICONS[l.kind]}
              title={LICENSE_KINDS[l.kind]?.label ?? "Ліцензія"}
              status={licenseLine(l)}
              to={subPath(network, store, l.id)}
            />
          ))}
        </SummaryList>
      ) : (
        <p className="text-sm text-muted-foreground">
          Ліцензій ще немає. Без ліцензії касир не пробиває в цьому магазині
          алкоголь, пиво й тютюн.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Ліцензія — на цей магазин. Фіскальні номери його кас мають бути вписані
        в ліцензію в податковій.
      </p>
      {canEdit && (
        <HeaderAction>
          <Button asChild>
            <Link to={subPath(network, store, "new")}>
              <Plus aria-hidden="true" />
              Додати ліцензію
            </Link>
          </Button>
        </HeaderAction>
      )}
    </div>
  );
}

/** Назва сторінки ліцензії (крок шляху): вид — чи «Нова ліцензія». Немає такої — null. */
export function licenseTitle(store, licenseId) {
  if (licenseId === "new") return "Нова ліцензія";
  const l = licensesOf(store).find((x) => x.id === licenseId);
  return l ? (LICENSE_KINDS[l.kind]?.label ?? "Ліцензія") : null;
}

/** «⋯» біля назви сторінки ліцензії: «Видалити ліцензію…» — через вікно підтвердження, як магазин. */
export function LicenseMenu({ network, store, licenseId }) {
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  if (licenseId === "new") return null;
  const label =
    LICENSE_KINDS[licensesOf(store).find((l) => l.id === licenseId)?.kind]
      ?.label ?? "Ліцензія";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label="Ще дії"
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" className="w-64">
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setConfirm(true)}
          >
            <Trash2 aria-hidden="true" />
            Видалити ліцензію…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDeleteButton
        open={confirm}
        onOpenChange={setConfirm}
        label="Видалити ліцензію…"
        title={`Видалити ліцензію «${label}»?`}
        description={`Після цього касир у магазині «${store.name}» не зможе пробити товари за цією ліцензією.`}
        errorMessage="Не вдалося видалити. Спробуйте ще раз."
        onDelete={() => deleteLicense(network.id, store.id, licenseId)}
        onDeleted={() =>
          navigate(pointPartPath(network.id, "stores", store.id, "excise"), {
            replace: true,
          })
        }
      />
    </>
  );
}

/**
 * Сторінка ліцензії: вид · номер (з витягу з реєстру) · діє з; «Зберегти» під полями ліворуч — і назад до списку.
 * Назва над полем, пояснення під ним; на ПК — пара полів у ряд, на телефоні — одне під одним.
 */
export function LicenseForm({ network, store, licenseId }) {
  const navigate = useNavigate();
  const current = licensesOf(store).find((l) => l.id === licenseId);
  const taken = new Set(
    licensesOf(store)
      .filter((l) => l.id !== licenseId)
      .map((l) => l.kind),
  );
  const firstFree = LICENSE_ORDER.find((k) => !taken.has(k)) ?? "alcohol";
  const [kind, setKind] = useState(current?.kind ?? firstFree);
  const [number, setNumber] = useState(current?.number ?? "");
  const [from, setFrom] = useState(current?.from ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (event) => {
    event.preventDefault();
    if (taken.has(kind)) {
      setError(
        `Ліцензія «${LICENSE_KINDS[kind].label}» в цьому магазині вже є.`,
      );
      return;
    }
    setSaving(true);
    setError("");
    try {
      await saveLicense(network.id, store.id, {
        id: current?.id,
        kind,
        number,
        from,
      });
      navigate(pointPartPath(network.id, "stores", store.id, "excise"));
    } catch (err) {
      setError(err?.message || "Не вдалося зберегти. Спробуйте ще раз.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="flex max-w-240 flex-col gap-6">
      <div className="grid gap-6 sm:grid-cols-2 sm:gap-x-3">
        <FormField
          id="license-kind"
          label="Вид ліцензії"
          description={LICENSE_KINDS[kind].hint}
        >
          {(p) => (
            <Select
              value={kind}
              onValueChange={(v) => {
                setKind(v);
                setError("");
              }}
            >
              <SelectTrigger
                id={p.id}
                aria-describedby={p["aria-describedby"]}
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {LICENSE_ORDER.map((k) => (
                  <SelectItem key={k} value={k} disabled={taken.has(k)}>
                    {LICENSE_KINDS[k].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
        <FormField
          id="license-number"
          label="Номер ліцензії"
          description="Реєстраційний номер з витягу з реєстру ліцензій"
        >
          {(p) => (
            <Input
              {...p}
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              inputMode="numeric"
              maxLength={30}
              autoComplete="off"
              placeholder="990012345678"
              className="tabular-nums"
            />
          )}
        </FormField>
        <FormField
          id="license-from"
          label="Діє з"
          description="Ліцензія безстрокова — досить дати початку"
        >
          {(p) => (
            <Input
              {...p}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          )}
        </FormField>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={saving} className="self-start">
        {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
        Зберегти
      </Button>
    </form>
  );
}
