import {
  TEXTS_SETTING_HEADING,
  textsSettingWords,
  type SettingRow,
  type TextsSetting,
} from "@/lib/owner/texts-setting";

function Rows({ rows }: { rows: SettingRow[] }) {
  return (
    <dl className="mt-2 flex flex-col">
      {rows.map((r) => (
        <div
          key={r.when}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 border-t border-app-line py-2"
        >
          <dt className="min-w-0 text-base">{r.when}</dt>
          <dd className="font-lead text-base font-bold">{r.answer}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Which texts the app sends on its own, in Account beside the test mode box
 * and in the same plain style: a setting, never an alarm. Drawn only from the
 * real answer; with none it says so rather than guess.
 */
export function TextsSettingNote({
  setting,
  failed = false,
}: {
  setting?: TextsSetting | undefined;
  failed?: boolean;
}) {
  if (!setting)
    return failed ? (
      <p className="text-sm text-app-muted">
        Couldn't check which texts go on their own. Pull down to try again.
      </p>
    ) : null;
  const w = textsSettingWords(setting);
  return (
    <section
      aria-labelledby="texts-setting-heading"
      data-texts-setting
      className="rounded-2xl border-2 border-app-line p-4"
    >
      <h2 id="texts-setting-heading" className="text-sm font-bold text-app-muted uppercase">
        {TEXTS_SETTING_HEADING}
      </h2>
      <p className="mt-2 text-lg font-semibold">{w.customers.lead}</p>
      <Rows rows={w.customers.rows} />
      {w.customers.notes.map((n) => (
        <p key={n} className="mt-2 text-base">
          {n}
        </p>
      ))}
      <p className="mt-4 text-base font-semibold">{w.shop.lead}</p>
      <Rows rows={w.shop.rows} />
    </section>
  );
}
