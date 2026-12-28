(() => {
  const STORAGE_CFG = "raichutv_studio_config";
  const STORAGE_GH = "raichutv_studio_github";

  const DEFAULT_CONFIG = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    brand: { appName: "RaichuTV", tagline: "Siempre en vivo.", announcement: "" },
    livePlaylists: [
      { id: "raichu_verified_builtin", name: "RaichuTV Verificada (Integrada)", url: "asset://verified_spanish.m3u", enabled: true, order: 0 }
    ],
    vodPlaylists: [],
    epgUrls: ["https://teleonline.github.io/epg/epg.xml.gz"],
    update: { latestVersionCode: 1, latestVersionName: "1.0.0", apkUrl: "", releaseNotes: "", forceUpdate: false }
  };

  let config = loadLocalConfig();
  let ghSettings = loadGhSettings();
  let lastRemoteSha = null;

  const $ = (id) => document.getElementById(id);

  function loadLocalConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_CFG);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }

  function saveLocalConfig() {
    config.updatedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_CFG, JSON.stringify(config));
    renderStats();
  }

  function loadGhSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_GH);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { owner: "imyragency-cmyk", repo: "raichutv", branch: "main", path: "config.json", token: "" };
  }

  function saveGhSettings() {
    ghSettings = {
      owner: $("ghOwner").value.trim() || "imyragency-cmyk",
      repo: $("ghRepo").value.trim() || "raichutv",
      branch: $("ghBranch").value.trim() || "main",
      path: $("ghPath").value.trim() || "config.json",
      token: $("ghToken").value.trim()
    };
    localStorage.setItem(STORAGE_GH, JSON.stringify(ghSettings));
    $("syncStatus").textContent = `Listo · Repo objetivo: ${ghSettings.owner}/${ghSettings.repo} (${ghSettings.branch})`;
  }

  function showToast(msg, isError = false) {
    const t = $("toast");
    t.textContent = msg;
    t.className = isError ? "toast error" : "toast";
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add("hidden"), 4500);
  }

  function normalizeGitHubUrl(url) {
    const m = url.trim().match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
    return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url.trim();
  }

  function bindNavigation() {
    const titles = {
      dashboard: "Escritorio",
      smart: "Importador Inteligente",
      live: "Listas TV en Vivo",
      vod: "Películas y Series VOD",
      epg: "Guía EPG (XMLTV)",
      updates: "Actualizaciones APK",
      github: "Conexión GitHub"
    };
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        const sec = btn.dataset.section;
        $("sec-" + sec).classList.add("active");
        $("pageTitle").textContent = titles[sec] || "RaichuTV Studio";
      });
    });
  }

  function renderAll() {
    $("brandName").value = config.brand?.appName || "RaichuTV";
    $("brandTagline").value = config.brand?.tagline || "Siempre en vivo.";
    $("brandAnnouncement").value = config.brand?.announcement || "";

    $("updCode").value = config.update?.latestVersionCode ?? 1;
    $("updName").value = config.update?.latestVersionName || "1.0.0";
    $("updApkUrl").value = config.update?.apkUrl || "";
    $("updNotes").value = config.update?.releaseNotes || "";
    $("updForce").checked = Boolean(config.update?.forceUpdate);

    $("ghOwner").value = ghSettings.owner;
    $("ghRepo").value = ghSettings.repo;
    $("ghBranch").value = ghSettings.branch;
    $("ghPath").value = ghSettings.path;
    $("ghToken").value = ghSettings.token;

    renderStats();
    renderLiveList();
    renderVodList();
    renderEpgList();
  }

  function renderStats() {
    $("statLive").textContent = (config.livePlaylists || []).filter((x) => x.enabled).length;
    $("statVod").textContent = (config.vodPlaylists || []).filter((x) => x.enabled).length;
    $("statEpg").textContent = (config.epgUrls || []).length;
    $("statVer").textContent = config.update?.latestVersionName || "1.0.0";
  }

  function renderLiveList() {
    const box = $("liveListContainer");
    box.innerHTML = "";
    const list = config.livePlaylists || [];
    if (!list.length) {
      box.innerHTML = `<p class="hint">No hay listas Live TV cargadas.</p>`;
      return;
    }
    list.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "item-row" + (item.enabled ? "" : " disabled");
      row.innerHTML = `
        <div class="item-meta">
          <div class="item-title">
            <span class="badge ${item.enabled ? "" : "off"}">${item.enabled ? "Activa" : "Pausada"}</span>
            ${escapeHtml(item.name)}
          </div>
          <div class="item-url">${escapeHtml(item.url)}</div>
        </div>
        <div class="item-actions">
          <button class="btn-secondary" data-act="up">↑</button>
          <button class="btn-secondary" data-act="down">↓</button>
          <button class="btn-secondary" data-act="test">Probar</button>
          <button class="btn-secondary" data-act="toggle">${item.enabled ? "Pausar" : "Activar"}</button>
          <button class="btn-danger" data-act="del">Borrar</button>
        </div>`;
      row.querySelector('[data-act="up"]').onclick = () => moveItem(list, idx, -1, renderLiveList);
      row.querySelector('[data-act="down"]').onclick = () => moveItem(list, idx, 1, renderLiveList);
      row.querySelector('[data-act="toggle"]').onclick = () => { item.enabled = !item.enabled; saveLocalConfig(); renderLiveList(); };
      row.querySelector('[data-act="del"]').onclick = () => { list.splice(idx, 1); reindexOrder(list); saveLocalConfig(); renderLiveList(); };
      row.querySelector('[data-act="test"]').onclick = () => testPlaylistUrl(item.url);
      box.appendChild(row);
    });
  }

  function renderVodList() {
    const box = $("vodListContainer");
    box.innerHTML = "";
    const list = config.vodPlaylists || [];
    if (!list.length) {
      box.innerHTML = `<p class="hint">Todavía no cargaste listas VOD. Cuando tengas una lista M3U o credenciales Xtream Codes, agregalas arriba y publicá en GitHub.</p>`;
      return;
    }
    list.forEach((item, idx) => {
      const isXt = item.type === "xtream";
      const detail = isXt ? `${item.server} · usuario: ${item.username}` : item.url;
      const row = document.createElement("div");
      row.className = "item-row" + (item.enabled ? "" : " disabled");
      row.innerHTML = `
        <div class="item-meta">
          <div class="item-title">
            <span class="badge ${isXt ? "xtream" : ""}">${isXt ? "Xtream" : "M3U VOD"}</span>
            <span class="badge ${item.enabled ? "" : "off"}">${item.enabled ? "Activa" : "Pausada"}</span>
            ${escapeHtml(item.name)}
          </div>
          <div class="item-url">${escapeHtml(detail)}</div>
        </div>
        <div class="item-actions">
          <button class="btn-secondary" data-act="toggle">${item.enabled ? "Pausar" : "Activar"}</button>
          <button class="btn-danger" data-act="del">Borrar</button>
        </div>`;
      row.querySelector('[data-act="toggle"]').onclick = () => { item.enabled = !item.enabled; saveLocalConfig(); renderVodList(); };
      row.querySelector('[data-act="del"]').onclick = () => { list.splice(idx, 1); saveLocalConfig(); renderVodList(); };
      box.appendChild(row);
    });
  }

  function renderEpgList() {
    const box = $("epgListContainer");
    box.innerHTML = "";
    (config.epgUrls || []).forEach((url, idx) => {
      const row = document.createElement("div");
      row.className = "item-row";
      row.innerHTML = `
        <div class="item-meta"><div class="item-url">${escapeHtml(url)}</div></div>
        <div class="item-actions"><button class="btn-danger">Borrar</button></div>`;
      row.querySelector("button").onclick = () => { config.epgUrls.splice(idx, 1); saveLocalConfig(); renderEpgList(); };
      box.appendChild(row);
    });
  }

  function moveItem(arr, idx, delta, rerender) {
    const target = idx + delta;
    if (target < 0 || target >= arr.length) return;
    const tmp = arr[idx];
    arr[idx] = arr[target];
    arr[target] = tmp;
    reindexOrder(arr);
    saveLocalConfig();
    rerender();
  }

  function reindexOrder(arr) {
    arr.forEach((it, i) => { it.order = i; });
  }

  async function testPlaylistUrl(url) {
    if (url.startsWith("asset://")) {
      showToast("Lista interna embebida en el APK (siempre disponible).");
      return;
    }
    try {
      showToast("Probando enlace...");
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const txt = await res.text();
      const count = (txt.match(/#EXTINF:/gi) || []).length;
      showToast(`Enlace activo: responde HTTP ${res.status} (${count} canales detectados).`);
    } catch (e) {
      showToast("No se pudo verificar desde el navegador (puede ser CORS o enlace caído): " + e.message, true);
    }
  }

  async function fetchFromGitHub() {
    saveGhSettings();
    const { owner, repo, branch, path, token } = ghSettings;
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`;
    const headers = { Accept: "application/vnd.github+json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const res = await fetch(apiUrl, { headers });
      if (res.status === 404) {
        lastRemoteSha = null;
        showToast("Todavía no existe config.json en el repo. Tocá 'Publicar en GitHub' para crearlo.");
        return;
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      lastRemoteSha = data.sha;
      const decoded = decodeURIComponent(escape(atob(data.content.replace(/\n/g, ""))));
      config = JSON.parse(decoded);
      saveLocalConfig();
      renderAll();
      showToast(`config.json cargado desde ${owner}/${repo} correctamente.`);
    } catch (e) {
      showToast("Error cargando de GitHub: " + e.message, true);
    }
  }

  async function publishToGitHub() {
    syncFormFieldsToConfig();
    saveGhSettings();
    const { owner, repo, branch, path, token } = ghSettings;
    if (!token) {
      showToast("Configurá primero tu GitHub Personal Access Token en 'Conexión GitHub'.", true);
      return;
    }
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    };
    try {
      // Get current SHA if unknown
      const check = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
      if (check.ok) {
        const meta = await check.json();
        lastRemoteSha = meta.sha;
      } else {
        lastRemoteSha = null;
      }
      const pretty = JSON.stringify(config, null, 2) + "\n";
      const contentB64 = btoa(unescape(encodeURIComponent(pretty)));
      const payload = {
        message: `RaichuTV Studio: actualizar config.json (${new Date().toLocaleString()})`,
        content: contentB64,
        branch
      };
      if (lastRemoteSha) payload.sha = lastRemoteSha;

      const put = await fetch(apiUrl, { method: "PUT", headers, body: JSON.stringify(payload) });
      if (!put.ok) {
        const err = await put.text();
        throw new Error(`HTTP ${put.status} ${err.slice(0, 120)}`);
      }
      const out = await put.json();
      lastRemoteSha = out.content?.sha || lastRemoteSha;
      showToast("¡Publicado en GitHub! Todas las apps RaichuTV recibirán los cambios al abrir o recargar.");
    } catch (e) {
      showToast("Error publicando en GitHub: " + e.message, true);
    }
  }

  function syncFormFieldsToConfig() {
    config.brand = {
      appName: $("brandName").value.trim() || "RaichuTV",
      tagline: $("brandTagline").value.trim() || "Siempre en vivo.",
      announcement: $("brandAnnouncement").value.trim()
    };
    config.update = {
      latestVersionCode: Math.max(1, parseInt($("updCode").value, 10) || 1),
      latestVersionName: $("updName").value.trim() || "1.0.0",
      apkUrl: $("updApkUrl").value.trim(),
      releaseNotes: $("updNotes").value.trim(),
      forceUpdate: $("updForce").checked
    };
    saveLocalConfig();
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Event bindings
  bindNavigation();
  renderAll();

  ["brandName", "brandTagline", "brandAnnouncement", "updCode", "updName", "updApkUrl", "updNotes", "updForce"]
    .forEach((id) => $(id).addEventListener("change", syncFormFieldsToConfig));

  $("btnAddLive").onclick = () => {
    const name = $("newLiveName").value.trim() || "Lista Live";
    const url = normalizeGitHubUrl($("newLiveUrl").value);
    if (!url) return showToast("Pegá una URL M3U válida.", true);
    config.livePlaylists = config.livePlaylists || [];
    config.livePlaylists.push({ id: "live_" + Date.now(), name, url, enabled: true, order: config.livePlaylists.length });
    $("newLiveName").value = "";
    $("newLiveUrl").value = "";
    saveLocalConfig();
    renderLiveList();
    showToast("Lista Live TV agregada. Recordá tocar 'Publicar en GitHub'.");
  };

  function setVodTab(mode) {
    ["vodModeM3u", "vodModeXtream", "vodModeTxt"].forEach((id) => $(id).classList.remove("active"));
    ["vodFormM3u", "vodFormXtream", "vodFormTxt"].forEach((id) => $(id).classList.add("hidden"));
    if (mode === "m3u") {
      $("vodModeM3u").classList.add("active");
      $("vodFormM3u").classList.remove("hidden");
    } else if (mode === "xtream") {
      $("vodModeXtream").classList.add("active");
      $("vodFormXtream").classList.remove("hidden");
    } else {
      $("vodModeTxt").classList.add("active");
      $("vodFormTxt").classList.remove("hidden");
    }
  }

  $("vodModeM3u").onclick = () => setVodTab("m3u");
  $("vodModeXtream").onclick = () => setVodTab("xtream");
  $("vodModeTxt").onclick = () => setVodTab("txt");

  const SERIES_EP_RE = /(?:\bS(\d{1,2})\s*E(\d{1,3})\b|\bT(\d{1,2})\s*E(\d{1,3})\b|\b(\d{1,2})x(\d{1,3})\b)/i;
  const XTREAM_URL_RE = /^(https?:\/\/[^/\s]+)\/(?:live|movie|series)\/([^/\s]+)\/([^/\s]+)\/[^/\s]+$/i;

  function parseVodTxt(raw) {
    const entries = [];
    let extinf = "", title = "";
    for (const lineRaw of (raw || "").split(/\r?\n/)) {
      const line = lineRaw.trim();
      if (!line || line.toUpperCase().startsWith("#EXTM3U")) continue;
      if (line.startsWith("#EXTINF:")) {
        extinf = line;
        const comma = line.lastIndexOf(",");
        title = comma >= 0 ? line.slice(comma + 1).trim() : "VOD";
        continue;
      }
      if (line.startsWith("#")) continue;
      if (/^https?:\/\//i.test(line)) {
        if (!extinf) {
          title = line.split("/").pop() || "VOD";
          extinf = `#EXTINF:-1 group-title="VOD",${title}`;
        }
        entries.push({ extinf, title, url: line });
        extinf = "";
        title = "";
      }
    }
    let movies = 0, episodes = 0;
    const seriesSet = new Set();
    let detectedXtream = null;
    for (const e of entries) {
      const m = e.title.match(SERIES_EP_RE);
      if (m) {
        episodes++;
        const show = e.title.slice(0, m.index).replace(/[\-–:|]+\s*$/, "").trim() || e.title;
        seriesSet.add(show.toLowerCase());
      } else {
        movies++;
      }
      if (!detectedXtream) {
        const xm = e.url.match(XTREAM_URL_RE);
        if (xm) detectedXtream = { server: xm[1], username: xm[2], password: xm[3] };
      }
    }
    return { entries, movies, episodes, seriesCount: seriesSet.size, detectedXtream };
  }

  let lastParsedTxt = null;
  function refreshVodTxtPreview() {
    const raw = $("newVodTxtContent").value;
    lastParsedTxt = parseVodTxt(raw);
    if (!lastParsedTxt.entries.length) {
      $("vodTxtSummary").textContent = "Pegá o cargá un archivo para ver el resumen detectado.";
      $("btnExtractXtreamFromTxt").classList.add("hidden");
      return;
    }
    let msg = `Detectado: ${lastParsedTxt.entries.length} enlaces · ${lastParsedTxt.movies} películas · ${lastParsedTxt.seriesCount} series (${lastParsedTxt.episodes} episodios).`;
    if (lastParsedTxt.detectedXtream) {
      msg += ` También se detectó servidor Xtream (${lastParsedTxt.detectedXtream.server}).`;
      $("btnExtractXtreamFromTxt").classList.remove("hidden");
    } else {
      $("btnExtractXtreamFromTxt").classList.add("hidden");
    }
    $("vodTxtSummary").textContent = msg;
  }

  $("newVodTxtContent").addEventListener("input", refreshVodTxtPreview);
  $("fileVodTxt").addEventListener("change", (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    if (!$("newVodTxtName").value.trim()) {
      $("newVodTxtName").value = file.name.replace(/\.(txt|m3u8?)$/i, "");
    }
    const reader = new FileReader();
    reader.onload = () => {
      $("newVodTxtContent").value = reader.result || "";
      refreshVodTxtPreview();
    };
    reader.readAsText(file);
  });

  $("btnExtractXtreamFromTxt").onclick = () => {
    if (!lastParsedTxt?.detectedXtream) return;
    const xt = lastParsedTxt.detectedXtream;
    const name = $("newVodTxtName").value.trim() || "Xtream Demo";
    config.vodPlaylists = config.vodPlaylists || [];
    config.vodPlaylists.push({
      id: "xt_" + Date.now(),
      name,
      type: "xtream",
      server: xt.server,
      username: xt.username,
      password: xt.password,
      enabled: true
    });
    saveLocalConfig();
    renderVodList();
    showToast(`Servidor Xtream '${name}' agregado. Tocá 'Publicar en GitHub' para aplicarlo.`);
  };

  $("btnUploadVodTxt").onclick = async () => {
    refreshVodTxtPreview();
    if (!lastParsedTxt?.entries.length) {
      return showToast("Cargá o pegá al menos un bloque #EXTINF + URL válida.", true);
    }
    saveGhSettings();
    const { owner, repo, branch, token } = ghSettings;
    if (!token) {
      return showToast("Configurá primero tu GitHub Personal Access Token en 'Conexión GitHub'.", true);
    }
    const name = $("newVodTxtName").value.trim() || "VOD Demo";
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "vod-demo";
    const remotePath = `playlists/vod-${slug}.m3u`;
    const m3uLines = ["#EXTM3U"];
    const seen = new Set();
    for (const e of lastParsedTxt.entries) {
      if (seen.has(e.url)) continue;
      seen.add(e.url);
      m3uLines.push(e.extinf, e.url);
    }
    const contentB64 = btoa(unescape(encodeURIComponent(m3uLines.join("\n") + "\n")));
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${remotePath}`;
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    };
    try {
      showToast("Subiendo archivo VOD a GitHub...");
      let sha = null;
      const check = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
      if (check.ok) sha = (await check.json()).sha;
      const payload = { message: `RaichuTV Studio: subir ${remotePath}`, content: contentB64, branch };
      if (sha) payload.sha = sha;
      const put = await fetch(apiUrl, { method: "PUT", headers, body: JSON.stringify(payload) });
      if (!put.ok) throw new Error("HTTP " + put.status);

      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${remotePath}`;
      config.vodPlaylists = (config.vodPlaylists || []).filter((x) => x.id !== `vod_${slug}`);
      config.vodPlaylists.push({ id: `vod_${slug}`, name, type: "m3u", url: rawUrl, enabled: true });
      saveLocalConfig();
      renderVodList();
      await publishToGitHub();
      $("newVodTxtContent").value = "";
      $("newVodTxtName").value = "";
      refreshVodTxtPreview();
    } catch (e) {
      showToast("Error subiendo el .TXT VOD: " + e.message, true);
    }
  };

  $("btnAddVodM3u").onclick = () => {
    const name = $("newVodM3uName").value.trim() || "VOD M3U";
    const url = normalizeGitHubUrl($("newVodM3uUrl").value);
    if (!url) return showToast("Pegá una URL M3U VOD válida.", true);
    config.vodPlaylists = config.vodPlaylists || [];
    config.vodPlaylists.push({ id: "vod_" + Date.now(), name, type: "m3u", url, enabled: true });
    $("newVodM3uName").value = "";
    $("newVodM3uUrl").value = "";
    saveLocalConfig();
    renderVodList();
    showToast("Fuente M3U VOD agregada.");
  };

  $("btnAddVodXtream").onclick = () => {
    const name = $("newVodXtName").value.trim() || "Xtream VOD";
    const server = $("newVodXtServer").value.trim().replace(/\/+$/, "");
    const username = $("newVodXtUser").value.trim();
    const password = $("newVodXtPass").value.trim();
    if (!server || !username) return showToast("Completá servidor y usuario Xtream.", true);
    config.vodPlaylists = config.vodPlaylists || [];
    config.vodPlaylists.push({ id: "xt_" + Date.now(), name, type: "xtream", server, username, password, enabled: true });
    $("newVodXtName").value = "";
    $("newVodXtServer").value = "";
    $("newVodXtUser").value = "";
    $("newVodXtPass").value = "";
    saveLocalConfig();
    renderVodList();
    showToast("Servidor Xtream Codes VOD agregado.");
  };

  $("btnAddEpg").onclick = () => {
    const url = $("newEpgUrl").value.trim();
    if (!url) return showToast("Ingresá una URL XMLTV válida.", true);
    config.epgUrls = config.epgUrls || [];
    if (!config.epgUrls.includes(url)) config.epgUrls.push(url);
    $("newEpgUrl").value = "";
    saveLocalConfig();
    renderEpgList();
    showToast("Guía EPG agregada.");
  };

  $("btnSaveGh").onclick = () => { saveGhSettings(); showToast("Conexión GitHub guardada en tu navegador."); };
  $("btnTestGh").onclick = fetchFromGitHub;
  $("btnLoadGithub").onclick = fetchFromGitHub;
  $("btnPublishTop").onclick = publishToGitHub;

  $("btnDownloadJson").onclick = () => {
    syncFormFieldsToConfig();
    const blob = new Blob([JSON.stringify(config, null, 2) + "\n"], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "config.json";
    a.click();
  };

  $("fileImportJson").onchange = (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        config = JSON.parse(reader.result);
        saveLocalConfig();
        renderAll();
        showToast("config.json importado correctamente.");
      } catch (e) {
        showToast("JSON inválido: " + e.message, true);
      }
    };
    reader.readAsText(file);
  };

  // ==================== SMART IMPORTER (AUTO-SPLIT LIVE/VOD + BACKUP OPCIÓN 2/3/4) ====================
  const SAFE_ADULT_EXCL = /\b(adult\s*swim|la\s*sexta|lasexta|sexta\s*tv)\b/i;
  const ADULT_BLOCK_RE = /(?:\bxxx\b|x\s*x\s*x|\+\s*18|\b18\s*\+|\bmayores\s*(?:de\s*)?18\b|\badult(?:o|os|s)?\b|\bporno?\b|pornhub|xvideos|xnxx|redtube|youporn|brazzers|playboy|penthouse|hustler|dorcel|sextreme|sextv|\bsex\s*tv\b|\bsexy\s*tv\b|\bhot\s*tv\b|\bprivate\s*tv\b|\bvenus\b|\bvivid\b|\bhentai\b|\berotic(?:o|a|os|as)?\b|\bnsfw\b|\bonlyfans\b)/i;
  const PREFIX_CLEAN_RE = /^(?:[🟢🟡🔴⚪🔵⚡⭐]+\s*)?(?:P\d+\s*[-–:|]\s*)?/u;
  const MIRROR_SUFFIX_RE = /\s*(?:[\[(]\s*(?:opci[oó]n|opc\.?)\s*\d+\s*[\])]|\bopc(?:i[oó]n)?\.?\s*\d+\b|\[v\d+\])/gi;

  let smartParsed = null;

  function isAdultText(text) {
    const norm = (text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const scrubbed = norm.replace(SAFE_ADULT_EXCL, " ");
    return ADULT_BLOCK_RE.test(scrubbed);
  }

  function analyzeSmartContent() {
    const raw = $("smartText").value || "";
    const blockAdult = $("smartBlockAdult").checked;
    const liveEntries = [];
    const vodEntries = [];
    const seenLive = new Set();
    const seenVod = new Set();
    let movieCount = 0, epCount = 0, adultBlocked = 0;
    const seriesSet = new Set();

    let extinf = "";
    for (const lineRaw of raw.split(/\r?\n/)) {
      const line = lineRaw.trim();
      if (!line || line.toUpperCase().startsWith("#EXTM3U")) continue;
      if (line.startsWith("#EXTINF:")) { extinf = line; continue; }
      if (line.startsWith("#")) continue;
      if (/^https?:\/\//i.test(line)) {
        if (!extinf) {
          const fallbackTitle = line.split("/").pop() || "Canal";
          extinf = `#EXTINF:-1,${fallbackTitle}`;
        }
        const comma = extinf.lastIndexOf(",");
        const head = comma >= 0 ? extinf.slice(0, comma) : extinf;
        const rawTitle = comma >= 0 ? extinf.slice(comma + 1).trim() : "Canal";
        if (blockAdult && isAdultText(extinf + " " + line)) {
          adultBlocked++;
          extinf = "";
          continue;
        }
        const isVod = /\/(?:movie|series)\//i.test(line) || /\.(?:mp4|mkv|avi)(?:\?|$)/i.test(line) || SERIES_EP_RE.test(rawTitle);
        if (isVod) {
          if (!seenVod.has(line)) {
            seenVod.add(line);
            vodEntries.push({ extinf, url: line });
            const sm = rawTitle.match(SERIES_EP_RE);
            if (sm) {
              epCount++;
              const show = rawTitle.slice(0, sm.index).replace(/[\-–:|]+\s*$/, "").trim() || rawTitle;
              seriesSet.add(show.toLowerCase());
            } else {
              movieCount++;
            }
          }
        } else {
          if (!seenLive.has(line)) {
            seenLive.add(line);
            const cleanTitle = rawTitle.replace(PREFIX_CLEAN_RE, "").replace(MIRROR_SUFFIX_RE, "").trim() || rawTitle;
            liveEntries.push({ extinf: `${head},${cleanTitle}`, url: line });
          }
        }
        extinf = "";
      }
    }

    smartParsed = { liveEntries, vodEntries, movieCount, epCount, seriesCount: seriesSet.size, adultBlocked };
    $("smLiveCount").textContent = liveEntries.length;
    $("smMovieCount").textContent = movieCount;
    $("smSeriesCount").textContent = `${seriesSet.size} (${epCount})`;
    $("smAdultCount").textContent = adultBlocked;

    const total = liveEntries.length + vodEntries.length;
    if (!total) {
      $("smartSummaryText").textContent = "No se detectaron enlaces válidos todavía.";
    } else {
      const modeLabel = $("smartPriority").value === "backup"
        ? "se agregará detrás de la principal para que los repetidos funcionen como Opción 2/3/4 automática"
        : "se agregará al principio con Prioridad 1";
      $("smartSummaryText").textContent = `Listo para publicar: ${liveEntries.length} canales en vivo y ${vodEntries.length} títulos VOD (${movieCount} pelis, ${seriesSet.size} series). En la app, ${modeLabel}.`;
    }
  }

  async function ghUploadRawFile(remotePath, textContent, commitMsg) {
    const { owner, repo, branch, token } = ghSettings;
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${remotePath}`;
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    };
    let sha = null;
    const check = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
    if (check.ok) sha = (await check.json()).sha;
    const payload = {
      message: commitMsg,
      content: btoa(unescape(encodeURIComponent(textContent))),
      branch
    };
    if (sha) payload.sha = sha;
    const put = await fetch(apiUrl, { method: "PUT", headers, body: JSON.stringify(payload) });
    if (!put.ok) throw new Error(`HTTP ${put.status} subiendo ${remotePath}`);
    return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${remotePath}`;
  }

  $("btnSmartAnalyze").onclick = analyzeSmartContent;
  $("smartText").addEventListener("input", analyzeSmartContent);
  $("smartBlockAdult").addEventListener("change", analyzeSmartContent);
  $("smartPriority").addEventListener("change", analyzeSmartContent);

  $("smartFile").addEventListener("change", (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    if (!$("smartName").value.trim()) {
      $("smartName").value = file.name.replace(/\.(txt|m3u8?)$/i, "");
    }
    const reader = new FileReader();
    reader.onload = () => {
      $("smartText").value = reader.result || "";
      analyzeSmartContent();
    };
    reader.readAsText(file);
  });

  $("btnSmartFetchUrl").onclick = async () => {
    const url = normalizeGitHubUrl($("smartUrl").value);
    if (!url) return showToast("Ingresá una URL válida.", true);
    try {
      showToast("Descargando lista para analizar...");
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const txt = await res.text();
      $("smartText").value = txt;
      if (!$("smartName").value.trim()) {
        $("smartName").value = url.split("/").pop()?.replace(/\.(m3u8?|txt)$/i, "") || "Lista Extra";
      }
      analyzeSmartContent();
      showToast("Lista descargada y analizada correctamente.");
    } catch (e) {
      showToast("El navegador bloqueó la descarga directa (HTTP/CORS). Descargá el .m3u en tu PC y cargalo con el botón 'Elegir archivo' de abajo.", true);
    }
  };

  $("btnSmartPublish").onclick = async () => {
    analyzeSmartContent();
    if (!smartParsed || (!smartParsed.liveEntries.length && !smartParsed.vodEntries.length)) {
      return showToast("Primero analizá una lista con al menos 1 enlace válido.", true);
    }
    saveGhSettings();
    if (!ghSettings.token) {
      return showToast("Configurá primero tu GitHub Personal Access Token en 'Conexión GitHub'.", true);
    }
    const name = $("smartName").value.trim() || "Lista Extra";
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || ("lista-" + Date.now());
    const isBackup = $("smartPriority").value === "backup";

    try {
      showToast("Separando y publicando listas en GitHub...");
      if (smartParsed.liveEntries.length) {
        const m3u = "#EXTM3U\n" + smartParsed.liveEntries.map((e) => `${e.extinf}\n${e.url}`).join("\n") + "\n";
        const rawUrl = await ghUploadRawFile(`playlists/live-${slug}.m3u`, m3u, `RaichuTV Studio: subir live-${slug}.m3u`);
        config.livePlaylists = (config.livePlaylists || []).filter((x) => x.id !== `live_${slug}`);
        const entry = { id: `live_${slug}`, name: isBackup ? `${name} (Respaldo)` : name, url: rawUrl, enabled: true, order: 0 };
        if (isBackup) {
          config.livePlaylists.push(entry);
        } else {
          config.livePlaylists.unshift(entry);
        }
        reindexOrder(config.livePlaylists);
      }

      if (smartParsed.vodEntries.length) {
        const m3u = "#EXTM3U\n" + smartParsed.vodEntries.map((e) => `${e.extinf}\n${e.url}`).join("\n") + "\n";
        const rawUrl = await ghUploadRawFile(`playlists/vod-${slug}.m3u`, m3u, `RaichuTV Studio: subir vod-${slug}.m3u`);
        config.vodPlaylists = (config.vodPlaylists || []).filter((x) => x.id !== `vod_${slug}`);
        config.vodPlaylists.push({ id: `vod_${slug}`, name: isBackup ? `${name} (VOD Respaldo)` : `${name} (VOD)`, type: "m3u", url: rawUrl, enabled: true });
      }

      saveLocalConfig();
      renderLiveList();
      renderVodList();
      await publishToGitHub();
      $("smartText").value = "";
      $("smartUrl").value = "";
      $("smartName").value = "";
      analyzeSmartContent();
    } catch (e) {
      showToast("Error publicando desde Importador Inteligente: " + e.message, true);
    }
  };
})();
