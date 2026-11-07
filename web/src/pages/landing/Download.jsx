// Головна → «Програма для ПК»: завантаження інсталятора для Windows.
import { C } from "./texts.js";

// site — /api/site (desktop — остання версія для Windows)
export function DownloadCard({ site }) {
  const rel = site?.desktop;
  const d = C.dl;
  return (
    <div className="land-get" id="download">
      <span className="land-get__icon"><img src="/img/icon-512.png" alt="" /></span>
      <div>
        <h3 className="land-get__name">{d.name}</h3>
        {rel ? (
          <p className="land-get__meta"><span className="chip chip--accent">{C.dl_version} {rel.version}</span><span>{rel.size_mb} {C.dl_mb}</span></p>
        ) : <p className="land-get__meta">{d.soon}</p>}
        <p className="land-get__meta">{d.kind}</p>
      </div>
      {rel && <a className="btn btn--primary btn--block" href={rel.url} data-dl-btn="win"><span className="ms">download</span>{d.btn}</a>}
    </div>
  );
}
