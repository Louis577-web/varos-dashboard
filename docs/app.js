/* VAROS — tableau de bord interactif (prototype, données de fraude simulées).
   Toute l'estimation est recalculée dans le navigateur à chaque changement de filtre. */
const LIGNES = ["T1", "T2", "T3", "T4", "BW1", "BW2"];
const COUL = { T1: "#e07f2e", T2: "#e3d528", T3: "#9f5172", T4: "#6494be", BW1: "#307030", BW2: "#70b858" };
const NAVY = "#0e2a47", TEAL = "#1e9aa8", TEAL2 = "#61b8c2", RED = "#e0393e", MUTED = "#738394";
const MAP_W = 3544, MAP_H = 1700;
const SIGMA_CALIB = 1.5; // kg : incertitude résiduelle sur le poids moyen après calibrage par comptages
const VIEW0 = { x: 120, y: 120, w: 3360, h: 1520 };
const JOURS_COURTS = ["Di", "Lu", "Ma", "Me", "Je", "Ve", "Sa"];
const fmt = (n) => Math.round(n).toLocaleString("fr-FR");
const pct = (x, d = 1) => (100 * x).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";

const state = { scenario: "central", ligne: "all", jour: "all", hMin: 5, hMax: 22, poids: 70, sel: null, seuil: 0.15, onlyRisk: false, tri: "F", equipes: 4, planJour: "semaine", page: "apercu" };
let D, P, charts = {}, view = { x: 0, y: 0, w: MAP_W, h: MAP_H };
const PAGES = {
  apercu: ["Vue d'ensemble", "Fraude estimée sur le réseau"],
  station: ["Fiche station", "Estimation détaillée d'une station"],
  analyses: ["Analyses", "Où et quand la fraude se concentre"],
  plan: ["Plan de contrôle", "Où envoyer les équipes de contrôle"],
  methode: ["Méthode & calibrage", "Comment VAROS estime la fraude"],
};

fetch("data/varos.json").then((r) => r.json()).then((data) => {
  D = data; P = data.params;
  initControls(); setSeuil(); initMap(); initCharts(); initRouter(); update();
});

/* ---------- Navigation entre pages (routeur par ancre #/page) ---------- */
function initRouter() {
  const go = () => {
    const p = (location.hash.replace("#/", "") || "apercu");
    state.page = PAGES[p] ? p : "apercu";
    document.querySelectorAll(".page").forEach((el) => el.classList.toggle("show", el.dataset.page === state.page));
    document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.page === state.page));
    document.getElementById("crumbPage").textContent = PAGES[state.page][0];
    document.getElementById("pageTitle").textContent = PAGES[state.page][1];
    document.body.classList.remove("nav-open");
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
    if (D && NET) renderPage(true);
  };
  window.addEventListener("hashchange", go);
  document.getElementById("burger").onclick = () => document.body.classList.toggle("nav-open");
  document.getElementById("scrim").onclick = () => document.body.classList.remove("nav-open");
  document.getElementById("btnFilters").onclick = () => document.body.classList.toggle("filters-open");
  go();
}

/* ---------- Estimation ---------- */
function joursActifs() {
  return D.jours.map((j, i) => i).filter((i) => {
    if (state.jour === "all") return true;
    if (state.jour === "semaine") return D.typeJour[i] === "semaine";
    if (state.jour === "weekend") return D.typeJour[i] !== "semaine";
    return String(i) === state.jour;
  });
}
function heuresIdx() { return D.heures.map((h, i) => i).filter((i) => D.heures[i] >= state.hMin && D.heures[i] <= state.hMax); }

// Agrège V, M, variance et « vérité » simulée sur un ensemble de cellules
function agrege(stations, jours, heures, p = state.poids) {
  let V = 0, M = 0, varM = 0, Nv = 0;
  for (const s of stations) for (const j of jours) for (const h of heures) {
    const m = s.M[state.scenario][j][h], v = s.V[j][h];
    V += v; M += m; Nv += s.Nvrai[state.scenario][j][h];
    const n = m / p;
    varM += P.poids_sd ** 2 * n + P.sigma_capteur ** 2 * s.P[j][h] + (P.erreur_flux * m) ** 2;
  }
  return estime(V, M, varM, Nv, p);
}
function estime(V, M, varM, Nv, p = state.poids) {
  const N = M / p, e = P.part_exempts;
  const sdN = Math.sqrt(varM) / p;
  const tau = N > 0 ? 1 - e - V / N : 0;
  // incertitude aléatoire (poids individuels, capteurs, flux) + systématique (calibrage de p̄)
  const sdAlea = N > 0 ? (V / (N * N)) * sdN : 0;
  const sdSys = M > 0 ? (V / M) * SIGMA_CALIB : 0;
  const sdTau = Math.sqrt(sdAlea ** 2 + sdSys ** 2);
  const tauVrai = Nv > 0 ? 1 - e - V / Nv : 0;
  return { V, M, N, F: Math.max(0, N * (1 - e) - V), tau, lo: tau - 1.645 * sdTau, hi: tau + 1.645 * sdTau, tauVrai };
}
const stationsFiltrees = () => D.stations.filter((s) => state.ligne === "all" || s.ligne === state.ligne);

/* ---------- Contrôles ---------- */
function setSeuil() {
  const c = D.params.scenarios[state.scenario];
  state.seuil = Math.round(150 * c) / 100;   // seuil d'alerte : 1,5 x le taux moyen du scénario
  const el = document.getElementById("seuil");
  el.min = Math.round(50 * c); el.max = Math.round(300 * c); el.value = Math.round(state.seuil * 100);
  document.getElementById("seuilLbl").textContent = el.value;
  const t = [0.6, 1, 1.4, 1.9].map((k) => Math.round(k * c * 100) + " %");
  document.getElementById("legTicks").innerHTML = `<span>≤ ${t[0]}</span><span>${t[1]}</span><span>${t[2]}</span><span>${t[3]}+</span>`;
}
function initControls() {
  const chips = document.getElementById("chipsLigne");
  const mk = (val, label, col) => {
    const b = document.createElement("button");
    b.className = "chip" + (val === state.ligne ? " on" : "");
    b.innerHTML = (col ? `<span class="dot" style="background:${col}"></span>` : "") + label;
    b.onclick = () => { state.ligne = val; document.getElementById("quick").classList.remove("show"); [...chips.children].forEach((c) => c.classList.remove("on")); b.classList.add("on"); update(); };
    chips.appendChild(b);
  };
  mk("all", "Réseau"); LIGNES.forEach((l) => mk(l, l, COUL[l]));
  const sc = document.getElementById("chipsScenario");
  [["bas", "Bas · 5 %"], ["central", "Central · 10 %"], ["haut", "Haut · 16 %"]].forEach(([v, t]) => {
    const b = document.createElement("button");
    b.className = "chip" + (v === state.scenario ? " on" : ""); b.textContent = t;
    b.onclick = () => { state.scenario = v; [...sc.children].forEach((c) => c.classList.remove("on")); b.classList.add("on"); setSeuil(); update(); };
    sc.appendChild(b);
  });

  const sj = document.getElementById("selJour");
  const opts = [["all", "Les 8 jours (1–8 déc.)"], ["semaine", "Jours de semaine"], ["weekend", "Week-end"]];
  D.jours.forEach((j, i) => { const d = new Date(j + "T12:00:00"); opts.push([String(i), `${JOURS_COURTS[d.getDay()]} ${d.getDate()} déc.`]); });
  sj.innerHTML = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
  sj.onchange = () => { state.jour = sj.value; update(); };

  const hMin = document.getElementById("hMin"), hMax = document.getElementById("hMax");
  const hopts = D.heures.map((h) => `<option value="${h}">${h}h</option>`).join("");
  hMin.innerHTML = hopts; hMax.innerHTML = D.heures.map((h) => `<option value="${h}">${h + 1}h</option>`).join("");
  hMin.value = state.hMin; hMax.value = state.hMax;
  hMin.onchange = () => { state.hMin = +hMin.value; if (state.hMax < state.hMin) { state.hMax = state.hMin; hMax.value = state.hMax; } update(); };
  hMax.onchange = () => { state.hMax = +hMax.value; if (state.hMin > state.hMax) { state.hMin = state.hMax; hMin.value = state.hMin; } update(); };

  const poids = document.getElementById("poids");
  poids.oninput = () => { state.poids = +poids.value; document.getElementById("pLbl").textContent = state.poids.toLocaleString("fr-FR"); clearTimeout(poids._t); poids._t = setTimeout(update, 60); };
  const seuil = document.getElementById("seuil");
  seuil.oninput = () => { state.seuil = seuil.value / 100; document.getElementById("seuilLbl").textContent = seuil.value; clearTimeout(seuil._t); seuil._t = setTimeout(drawMap, 120); };
  document.getElementById("onlyRisk").onchange = (e) => { state.onlyRisk = e.target.checked; drawMap(); };
  document.getElementById("triPar").onchange = (e) => { state.tri = e.target.value; drawTable(); };
  const eq = document.getElementById("equipes");
  eq.oninput = () => { state.equipes = +eq.value; document.getElementById("eqLbl").textContent = eq.value; drawPlan(); };
  document.getElementById("planJour").onchange = (e) => { state.planJour = e.target.value; drawPlan(); };
  document.getElementById("quickClose").onclick = () => { document.getElementById("quick").classList.remove("show"); };

  // liste des stations, groupées par ligne
  const ss = document.getElementById("selStation");
  ss.innerHTML = LIGNES.map((l) => `<optgroup label="${l}">` + D.stations.filter((s) => s.ligne === l).sort((a, b) => a.code.localeCompare(b.code))
    .map((s) => `<option value="${s.code}">${s.nom}</option>`).join("") + "</optgroup>").join("");
  ss.onchange = () => { state.sel = ss.value; renderPage(); };
}

/* ---------- Carte ---------- */
const svgNS = "http://www.w3.org/2000/svg";
function initMap() {
  const svg = document.getElementById("map");
  svg.setAttribute("preserveAspectRatio", "xMidYMid slice");
  const img = document.createElementNS(svgNS, "image");
  img.setAttribute("href", "assets/carte-reseau.webp"); img.setAttribute("width", MAP_W); img.setAttribute("height", MAP_H);
  svg.appendChild(img);
  const veil = document.createElementNS(svgNS, "rect");
  Object.entries({ width: MAP_W, height: MAP_H, fill: "#fff", opacity: 0.28 }).forEach(([k, v]) => veil.setAttribute(k, v));
  svg.appendChild(veil);
  const g = document.createElementNS(svgNS, "g"); g.id = "bubbles"; svg.appendChild(g);
  view = { ...VIEW0 }; applyView();

  const wrap = document.getElementById("mapWrap");
  const toMap = (cx, cy) => { const r = svg.getBoundingClientRect(); const s = Math.min(view.w / r.width, view.h / r.height);
    const ox = view.x + (view.w - r.width * s) / 2, oy = view.y + (view.h - r.height * s) / 2; return [ox + (cx - r.left) * s, oy + (cy - r.top) * s, s]; };
  wrap.addEventListener("wheel", (e) => { e.preventDefault(); const [mx, my] = toMap(e.clientX, e.clientY); zoom(e.deltaY < 0 ? 0.85 : 1 / 0.85, mx, my); }, { passive: false });
  let drag = null;
  wrap.addEventListener("pointerdown", (e) => { if (e.target.classList.contains("bubble")) return; drag = { x: e.clientX, y: e.clientY, v: { ...view } }; wrap.classList.add("drag"); wrap.setPointerCapture(e.pointerId); });
  wrap.addEventListener("pointermove", (e) => { if (!drag) return; const [, , s] = toMap(0, 0); view.x = drag.v.x - (e.clientX - drag.x) * s; view.y = drag.v.y - (e.clientY - drag.y) * s; applyView(); });
  wrap.addEventListener("pointerup", () => { drag = null; wrap.classList.remove("drag"); });
  document.getElementById("zIn").onclick = () => zoom(0.75);
  document.getElementById("zOut").onclick = () => zoom(1 / 0.75);
  document.getElementById("zReset").onclick = () => { view = { ...VIEW0 }; applyView(); };
}
function zoom(f, cx = view.x + view.w / 2, cy = view.y + view.h / 2) {
  const nw = Math.min(MAP_W * 1.2, Math.max(400, view.w * f)), k = nw / view.w;
  view = { x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k, w: nw, h: view.h * k }; applyView();
}
function applyView() { document.getElementById("map").setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`); }

function couleurTaux(t) {
  const c = D.params.scenarios[state.scenario];   // échelle relative au scénario
  const stops = [[0.6 * c, [255, 214, 210]], [c, [255, 138, 128]], [1.4 * c, [224, 57, 62]], [1.9 * c, [142, 15, 20]]];
  if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
    const [a, ca] = stops[i - 1], [b, cb] = stops[i], u = (t - a) / (b - a);
    return `rgb(${ca.map((c, k) => Math.round(c + (cb[k] - c) * u))})`;
  }
  return `rgb(${stops[3][1]})`;
}

let EST = []; // estimations par station pour la sélection courante
function drawMap() {
  const g = document.getElementById("bubbles"); g.innerHTML = "";
  const maxF = Math.max(...EST.map((e) => e.F), 1);
  const tip = document.getElementById("tip"), wrap = document.getElementById("mapWrap");
  const list = [...EST].sort((a, b) => b.F - a.F);
  let i = 0;
  for (const e of list) {
    const s = e.s;
    const actif = state.ligne === "all" || s.ligne === state.ligne;
    const risque = e.tau >= state.seuil;
    if (state.onlyRisk && !risque) continue;
    const r = (risque ? 12 : 7) + (risque ? 46 : 26) * Math.sqrt(e.F / maxF);
    if (risque && actif) {
      const p = document.createElementNS(svgNS, "circle");
      p.setAttribute("cx", s.x); p.setAttribute("cy", s.y); p.setAttribute("r", r); p.setAttribute("class", "pulse");
      g.appendChild(p);
    }
    const c = document.createElementNS(svgNS, "circle");
    c.setAttribute("cx", s.x); c.setAttribute("cy", s.y); c.setAttribute("r", 0);
    c.setAttribute("fill", couleurTaux(e.tau)); c.setAttribute("fill-opacity", !actif ? 0.12 : risque ? 0.88 : 0.5);
    c.setAttribute("stroke", risque ? "#8e0f14" : "#ff8a80"); c.setAttribute("stroke-width", risque ? 2.5 : 1.5);
    c.setAttribute("class", "bubble" + (state.sel === s.code ? " sel" : ""));
    c.addEventListener("mousemove", (ev) => {
      const rr = wrap.getBoundingClientRect();
      tip.innerHTML = `<b>${s.nom}</b> · ${s.ligne}<br>Taux estimé : <b>${pct(e.tau)}</b> <span style="opacity:.7">[${pct(e.lo)} ; ${pct(e.hi)}]</span><br>Voyages frauduleux estimés : <b>${fmt(e.F / joursActifs().length)}</b> / jour<br>Validations : ${fmt(e.V / joursActifs().length)} / jour`;
      let x = ev.clientX - rr.left + 14, y = ev.clientY - rr.top + 14;
      if (x > rr.width - 250) x -= 270; if (y > rr.height - 110) y -= 120;
      tip.style.left = x + "px"; tip.style.top = y + "px"; tip.style.opacity = 1;
    });
    c.addEventListener("mouseleave", () => (tip.style.opacity = 0));
    c.addEventListener("click", () => { state.sel = s.code; showQuick(e); g.querySelectorAll(".sel").forEach((x) => x.classList.remove("sel")); c.classList.add("sel"); });
    g.appendChild(c);
    // animation : la bulle « pousse » depuis un rayon nul
    c.style.transitionDelay = Math.min(i, 150) * 4 + "ms";
    requestAnimationFrame(() => requestAnimationFrame(() => c.setAttribute("r", r)));
    i++;
  }
}
function showQuick(e) {
  const nj = joursActifs().length, q = document.getElementById("quick");
  const lb = document.getElementById("qLigne"); lb.textContent = e.s.ligne; lb.style.background = COUL[e.s.ligne];
  document.getElementById("qCode").textContent = e.s.code + (e.s.terminus ? " · terminus" : "");
  document.getElementById("qNom").textContent = e.s.nom;
  document.getElementById("qTaux").textContent = pct(e.tau);
  document.getElementById("qIC").textContent = `IC 90 % : ${pct(e.lo, 0)} – ${pct(e.hi, 0)}`;
  document.getElementById("qF").innerHTML = `<b>${fmt(e.F / nj)}</b> voyages frauduleux / jour · ${fmt(e.V / nj)} validations / jour`;
  q.classList.remove("show"); void q.offsetWidth; q.classList.add("show");
}

/* ---------- Graphiques ---------- */
function initCharts() {
  ["chartProduits", "chartStHoraire", "chartStJours", "chartHoraire", "chartHeat", "chartPlan", "chartSens"]
    .forEach((id) => (charts[id] = echarts.init(document.getElementById(id), null, { renderer: "svg" })));
  let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => Object.values(charts).forEach((c) => c.resize()), 120); });
}
const AX = { axisLine: { lineStyle: { color: "#cfdbe2" } }, axisLabel: { color: MUTED, fontFamily: "DM Sans" }, splitLine: { lineStyle: { color: "#eef2f5" } } };
const TT = { backgroundColor: NAVY, borderWidth: 0, textStyle: { color: "#fff", fontFamily: "DM Sans" } };

let NET;
function update() {
  const J = joursActifs(), H = heuresIdx();
  EST = D.stations.map((s) => ({ s, ...agrege([s], J, H) }));
  NET = agrege(stationsFiltrees(), J, H);
  renderPage();
}
// Dessine seulement la page affichée (les graphiques d'une page cachée n'ont pas de taille)
function renderPage(entering = false) {
  const J = joursActifs(), H = heuresIdx();
  const p = state.page;
  if (p === "apercu") { drawKpis(J); drawMap(); drawAlerts(J, H); }
  if (p === "station") { if (!state.sel) state.sel = [...EST].sort((a, b) => b.F - a.F)[0].s.code; drawStation(J, H); }
  if (p === "analyses") { drawHoraire(J, H); drawHeat(J, H); drawTable(); }
  if (p === "plan") drawPlan();
  if (p === "methode") drawSens(J, H);
  if (entering) setTimeout(() => Object.values(charts).forEach((c) => c.resize()), 30);
}

// Compteur animé : la valeur défile jusqu'à sa cible
function countTo(el, to, format) {
  const from = el._v ?? 0, t0 = performance.now(), d = 650;
  el._v = to;
  const step = (t) => { const u = Math.min(1, (t - t0) / d), k = 1 - Math.pow(1 - u, 3);
    el.textContent = format(from + (to - from) * k); if (u < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function drawKpis(J) {
  const net = NET, nj = J.length;
  countTo(document.getElementById("kTaux"), net.tau, (v) => pct(v));
  document.getElementById("kTauxIC").textContent = `IC 90 % : ${pct(net.lo)} – ${pct(net.hi)}`;
  countTo(document.getElementById("kVoy"), net.N / nj, fmt);
  document.getElementById("kVal").textContent = `dont ${fmt(net.V / nj)} validations réelles`;
  countTo(document.getElementById("kFr"), net.F / nj, fmt);
  document.getElementById("kFrSub").textContent = `≈ ${fmt(net.F / nj / stationsFiltrees().length)} par station et par jour`;
  countTo(document.getElementById("kDH"), (net.F / nj) * 8, (v) => fmt(v) + " DH");
}

function drawStation(J, H) {
  const s = D.stations.find((x) => x.code === state.sel);
  const e = EST.find((x) => x.s.code === s.code);
  document.getElementById("selStation").value = s.code;
  document.getElementById("sNom").textContent = s.nom;
  const b = document.getElementById("sLigne");
  b.textContent = s.ligne; b.style.background = COUL[s.ligne]; b.style.color = "#fff";
  document.getElementById("sCode").textContent = s.code + (s.terminus ? " · terminus" : "");
  countTo(document.getElementById("sTaux"), e.tau, (v) => pct(v));
  document.getElementById("sIC").textContent = `Intervalle à 90 % : ${pct(e.lo)} – ${pct(e.hi)}`;
  document.getElementById("sGauge").style.width = Math.min(100, Math.max(0, e.tau / 0.4) * 100) + "%";
  document.getElementById("sVraiMark").style.left = Math.min(100, Math.max(0, e.tauVrai / 0.4) * 100) + "%";
  document.getElementById("sVrai").textContent = `vrai simulé : ${pct(e.tauVrai)}`;
  document.getElementById("sV").textContent = fmt(e.V / J.length);
  document.getElementById("sN").textContent = fmt(e.N / J.length);
  document.getElementById("sF").textContent = fmt(e.F / J.length);
  const rang = [...EST].sort((a, b) => b.F - a.F).findIndex((x) => x.s.code === s.code) + 1;
  document.getElementById("sRang").textContent = `${rang} / 150`;
  const src = [s];
  const prod = {};
  src.forEach((x) => Object.entries(x.produits).forEach(([k, v]) => (prod[k] = (prod[k] || 0) + v)));
  const ev = src.reduce((a, x) => a + x.evenements, 0), corr = src.reduce((a, x) => a + x.correspondances, 0), tot = src.reduce((a, x) => a + x.premieres + x.correspondances, 0);
  document.getElementById("sEv").innerHTML = `Correspondances : <b>${pct(corr / tot, 0)}</b> des validations · Événements billettiques suspects (sortie frauduleuse, entrée suspecte) : <b>${ev}</b> sur 8 jours <i>(réel)</i>`;
  const pal = [NAVY, TEAL, TEAL2, "#98d1d7", "#2b445d", RED, "#c7e6e9", "#738394", "#e8a870"];
  charts.chartProduits.setOption({
    tooltip: { ...TT, trigger: "item", formatter: (p) => `${p.name}<br><b>${fmt(p.value)}</b> (${p.percent.toLocaleString("fr-FR")} %)` },
    legend: { orient: "vertical", right: 0, top: "middle", itemWidth: 9, itemHeight: 9, textStyle: { fontSize: 11, color: MUTED }, formatter: (n) => (n.length > 20 ? n.slice(0, 19) + "…" : n) },
    series: [{ type: "pie", radius: ["48%", "78%"], center: ["26%", "50%"], label: { show: false }, itemStyle: { borderColor: "#fff", borderWidth: 2 },
      data: Object.entries(prod).sort((a, b) => b[1] - a[1]).map(([name, value], i) => ({ name, value, itemStyle: { color: pal[i % pal.length] } })) }],
  }, true);
  document.getElementById("hTitleSt").textContent = "Profil horaire · " + s.nom;
  horaireChart(charts.chartStHoraire, [s], J, H);
  // jour par jour : taux et intervalle
  const days = D.jours.map((j, i) => i), rows = days.map((j) => agrege([s], [j], H));
  const lab = D.jours.map((j) => { const d = new Date(j + "T12:00:00"); return `${JOURS_COURTS[d.getDay()]} ${d.getDate()}`; });
  charts.chartStJours.setOption({
    tooltip: { ...TT, trigger: "axis", formatter: (ps) => { const r = rows[ps[0].dataIndex];
      return `<b>${lab[ps[0].dataIndex]} déc.</b><br>Taux estimé : <b>${pct(r.tau)}</b> [${pct(r.lo)} ; ${pct(r.hi)}]<br>Validations : ${fmt(r.V)}`; } },
    legend: { top: 0, textStyle: { color: MUTED }, data: ["Taux estimé", "Intervalle 90 %", "Validations"] },
    grid: { left: 48, right: 52, top: 36, bottom: 30 },
    xAxis: { type: "category", data: lab, ...AX },
    yAxis: [{ type: "value", ...AX, min: 0, axisLabel: { ...AX.axisLabel, formatter: (v) => Math.round(v * 100) + " %" } },
            { type: "value", ...AX, splitLine: { show: false }, axisLabel: { ...AX.axisLabel, formatter: (v) => (v >= 1000 ? Math.round(v / 1000) + " k" : v) } }],
    series: [
      { name: "Validations", type: "bar", yAxisIndex: 1, data: rows.map((r) => r.V), itemStyle: { color: "#e3eaef", borderRadius: [4, 4, 0, 0] }, barWidth: "55%" },
      { name: "IC bas", type: "line", data: rows.map((r) => Math.max(0, r.lo)), lineStyle: { opacity: 0 }, symbol: "none", stack: "ic", silent: true },
      { name: "Intervalle 90 %", type: "line", data: rows.map((r) => r.hi - Math.max(0, r.lo)), lineStyle: { opacity: 0 }, symbol: "none", stack: "ic", areaStyle: { color: "rgba(97,184,194,.3)" }, itemStyle: { color: "rgba(97,184,194,.6)" }, silent: true },
      { name: "Taux estimé", type: "line", data: rows.map((r) => r.tau), itemStyle: { color: RED }, lineStyle: { width: 3 }, symbolSize: 8 },
    ],
  }, true);
}

function drawHoraire(J, H) {
  document.getElementById("hTitle").textContent = "Profil horaire · " + (state.ligne === "all" ? "réseau" : "ligne " + state.ligne);
  horaireChart(charts.chartHoraire, stationsFiltrees(), J, H);
}
function horaireChart(chart, src, J, H) {
  const rows = H.map((h) => agrege(src, J, [h]));
  const labels = H.map((h) => D.heures[h] + "h");
  chart.setOption({
    tooltip: { ...TT, trigger: "axis", valueFormatter: (v) => (v < 1 && v > -1 ? pct(v) : fmt(v)) },
    legend: { top: 0, textStyle: { color: MUTED } },
    grid: { left: 52, right: 52, top: 36, bottom: 30 },
    xAxis: { type: "category", data: labels, ...AX },
    yAxis: [{ type: "value", ...AX, axisLabel: { ...AX.axisLabel, formatter: (v) => (v >= 1000 ? v / 1000 + " k" : v) } },
            { type: "value", ...AX, splitLine: { show: false }, axisLabel: { ...AX.axisLabel, formatter: (v) => Math.round(v * 100) + " %" }, min: 0 }],
    series: [
      { name: "Voyageurs estimés", type: "bar", data: rows.map((r) => r.N), itemStyle: { color: TEAL2, borderRadius: [4, 4, 0, 0] }, barGap: "-100%" },
      { name: "Validations", type: "bar", data: rows.map((r) => r.V), itemStyle: { color: NAVY, borderRadius: [4, 4, 0, 0] }, barWidth: "45%" },
      { name: "Taux estimé", type: "line", yAxisIndex: 1, smooth: true, data: rows.map((r) => r.tau), itemStyle: { color: RED }, lineStyle: { width: 3 }, symbolSize: 6 },
    ],
  }, true);
}

function drawHeat(J, H) {
  const data = [];
  LIGNES.forEach((l, li) => { const src = D.stations.filter((s) => s.ligne === l); H.forEach((h, hi) => data.push([hi, li, +agrege(src, J, [h]).tau.toFixed(4)])); });
  charts.chartHeat.setOption({
    tooltip: { ...TT, formatter: (p) => `${LIGNES[p.value[1]]} · ${D.heures[H[p.value[0]]]}h<br>Taux estimé : <b>${pct(p.value[2])}</b>` },
    grid: { left: 46, right: 16, top: 10, bottom: 64 },
    xAxis: { type: "category", data: H.map((h) => D.heures[h] + "h"), ...AX, splitArea: { show: false } },
    yAxis: { type: "category", data: LIGNES, ...AX, inverse: true },
    visualMap: { min: 0, max: 2 * D.params.scenarios[state.scenario], calculable: true, orient: "horizontal", left: "center", bottom: 0, itemHeight: 160, itemWidth: 10,
      inRange: { color: ["#f3f8f9", "#ffd6d2", "#ff8a80", "#e0393e", "#8e0f14"] }, formatter: (v) => Math.round(v * 100) + " %", textStyle: { color: MUTED } },
    series: [{ type: "heatmap", data, itemStyle: { borderColor: "#fff", borderWidth: 2, borderRadius: 4 }, emphasis: { itemStyle: { borderColor: NAVY } } }],
  }, true);
}

function drawTable() {
  const rows = EST.filter((e) => state.ligne === "all" || e.s.ligne === state.ligne)
    .sort((a, b) => (state.tri === "F" ? b.F - a.F : b.tau - a.tau)).slice(0, 15);
  const maxF = Math.max(...rows.map((r) => r.F), 1);
  const tb = document.querySelector("#tblTop tbody");
  tb.innerHTML = rows.map((e, i) => `<tr data-code="${e.s.code}"><td>${i + 1}</td><td><b>${e.s.nom}</b></td>
    <td><span class="lb" style="background:${COUL[e.s.ligne]}">${e.s.ligne}</span></td>
    <td class="r"><b>${pct(e.tau)}</b></td><td class="r muted hide-sm">${pct(e.lo, 0)} – ${pct(e.hi, 0)}</td>
    <td class="r">${fmt(e.F / joursActifs().length)}</td><td class="hide-sm" style="width:70px"><div class="bar" style="width:${(e.F / maxF) * 100}%"></div></td></tr>`).join("");
  tb.querySelectorAll("tr").forEach((tr) => (tr.onclick = () => { state.sel = tr.dataset.code; location.hash = "#/station"; }));
}

function drawPlan() {
  const J = D.jours.map((j, i) => i).filter((i) => D.typeJour[i] === state.planJour);
  const st = stationsFiltrees(), K = Math.min(state.equipes, st.length);
  const covered = [], random = [], picks = [];
  D.heures.forEach((h, hi) => {
    const fs = st.map((s) => ({ s, F: agrege([s], J, [hi]).F / J.length })).sort((a, b) => b.F - a.F);
    const tot = fs.reduce((a, x) => a + x.F, 0);
    covered.push(fs.slice(0, K).reduce((a, x) => a + x.F, 0));
    random.push((tot * K) / st.length);
    picks.push(fs.slice(0, K).map((x) => x.s.nom));
  });
  const totC = covered.reduce((a, b) => a + b, 0), totR = random.reduce((a, b) => a + b, 0);
  charts.chartPlan.setOption({
    tooltip: { ...TT, trigger: "axis", formatter: (ps) => { const i = ps[0].dataIndex;
      return `<b>${D.heures[i]}h–${D.heures[i] + 1}h</b><br>Équipes : ${picks[i].join(", ")}<br>Voyages frauduleux exposés au contrôle : <b>${fmt(covered[i])}</b> (au hasard : ${fmt(random[i])})`; } },
    legend: { top: 0, textStyle: { color: MUTED } },
    grid: { left: 48, right: 12, top: 34, bottom: 28 },
    xAxis: { type: "category", data: D.heures.map((h) => h + "h"), ...AX },
    yAxis: { type: "value", ...AX, axisLabel: { ...AX.axisLabel, formatter: (v) => fmt(v) } },
    series: [
      { name: "Plan VAROS (ciblé)", type: "bar", data: covered, itemStyle: { color: RED, borderRadius: [4, 4, 0, 0] } },
      { name: "Affectation au hasard", type: "line", data: random, itemStyle: { color: NAVY }, lineStyle: { type: "dashed" }, symbol: "none" },
    ],
  }, true);
  const jour = state.planJour === "semaine" ? "jour de semaine" : state.planJour;
  document.getElementById("planKpi").innerHTML = `
    <div><div class="pk-v">${fmt(totC)}</div><div class="pk-l">voyages frauduleux passant par les stations contrôlées, par ${jour}</div></div>
    <div><div class="pk-v">× ${(totC / totR).toLocaleString("fr-FR", { maximumFractionDigits: 1 })}</div><div class="pk-l">par rapport à une affectation au hasard des mêmes équipes</div></div>
    <div><div class="pk-v">${K * D.heures.length}</div><div class="pk-l">créneaux équipe × heure dans la journée</div></div>`;
  document.getElementById("planGrid").innerHTML = D.heures.map((h, i) => `<div class="ph"><div class="ph-h">${h}h–${h + 1}h</div>
    ${picks[i].map((n, k) => `<span class="ph-s" style="animation-delay:${(i * 3 + k) * 12}ms">${k + 1}. ${n}</span>`).join("")}</div>`).join("");
}

function drawSens(J, H) {
  const src = stationsFiltrees();
  const ps = []; for (let p = 60; p <= 80; p += 1) ps.push(p);
  const vals = ps.map((p) => agrege(src, J, H, p));
  const vrai = vals[0].tauVrai;
  charts.chartSens.setOption({
    tooltip: { ...TT, trigger: "axis", valueFormatter: (v) => pct(v) },
    legend: { top: 0, textStyle: { color: MUTED }, data: ["Taux estimé", "Intervalle 90 %", "Vrai simulé"] },
    grid: { left: 50, right: 14, top: 34, bottom: 34 },
    xAxis: { type: "category", data: ps.map((p) => p + " kg"), ...AX },
    yAxis: { type: "value", ...AX, axisLabel: { ...AX.axisLabel, formatter: (v) => Math.round(v * 100) + " %" } },
    series: [
      { name: "IC 90 % bas", type: "line", data: vals.map((v) => v.lo), lineStyle: { opacity: 0 }, symbol: "none", stack: "ic", silent: true },
      { name: "Intervalle 90 %", type: "line", data: vals.map((v) => v.hi - v.lo), lineStyle: { opacity: 0 }, symbol: "none", stack: "ic", areaStyle: { color: "rgba(97,184,194,.25)" }, itemStyle: { color: "rgba(97,184,194,.5)" }, silent: true, tooltip: { show: false } },
      { name: "Taux estimé", type: "line", data: vals.map((v) => v.tau), itemStyle: { color: TEAL }, lineStyle: { width: 3 }, symbolSize: 5,
        markPoint: { symbol: "pin", symbolSize: 44, itemStyle: { color: RED }, label: { formatter: (p) => Math.round(p.value * 100) + "%", fontSize: 11 },
          data: [{ coord: [ps.indexOf(Math.round(state.poids)), agrege(src, J, H, Math.round(state.poids)).tau], value: agrege(src, J, H, Math.round(state.poids)).tau }] } },
      { name: "Vrai simulé", type: "line", data: ps.map(() => vrai), itemStyle: { color: NAVY }, lineStyle: { type: "dashed" }, symbol: "none" },
    ],
  }, true);
}

function drawAlerts(J, H) {
  const top = EST.filter((e) => state.ligne === "all" || e.s.ligne === state.ligne).sort((a, b) => b.F - a.F).slice(0, 5);
  const el = document.getElementById("alerts");
  el.innerHTML = top.map((e, i) => {
    let best = H[0], bf = -1;
    H.forEach((h) => { const f = agrege([e.s], J, [h]).F; if (f > bf) { bf = f; best = h; } });
    return `<div class="alert" data-code="${e.s.code}"><div class="a-top"><span class="a-rank">#${i + 1}</span><span class="lb" style="background:${COUL[e.s.ligne]}">${e.s.ligne}</span></div>
      <div class="a-nom" title="${e.s.nom}">${e.s.nom}</div><div class="a-val"><b>${pct(e.tau)}</b> · ${fmt(e.F / J.length)} fraudes/j</div>
      <div class="a-val">pic : ${D.heures[best]}h–${D.heures[best] + 1}h</div></div>`;
  }).join("");
  el.querySelectorAll(".alert").forEach((a) => (a.onclick = () => { state.sel = a.dataset.code; location.hash = "#/station"; }));
}
