const form = document.getElementById("videoForm");
const fileInput = document.getElementById("videoFile");
const confidence = document.getElementById("confidence");
const linePosition = document.getElementById("linePosition");
const button = document.getElementById("processButton");
const message = document.getElementById("message");
const progressArea = document.getElementById("progressArea");
const results = document.getElementById("results");

let activeProfile = null;
let userHives = [];
let editingHiveId = null;
let myAnalyses = [];
let availableRegions = [];

// Cached datasets for Manager & Admin filtering
let mgmtProfiles = [];
let mgmtHives = [];
let mgmtAnalyses = [];
let adminLogsVisibleLimit = 5;

// =====================================================================
// LIGHT / DARK MODE THEME SWITCH
// =====================================================================
function applyTheme(theme) {
    const resolved = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", resolved);
    localStorage.setItem("honeybee_theme", resolved);

    const icon = document.getElementById("themeToggleIcon");
    const text = document.getElementById("themeToggleText");
    if (icon && text) {
        icon.textContent = resolved === "light" ? "☾" : "☀";
        text.textContent = resolved === "light" ? "Dark" : "Light";
    }
}

applyTheme(localStorage.getItem("honeybee_theme") || "dark");

document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(current === "dark" ? "light" : "dark");
});

// =====================================================================
// SLIDERS & MODEL STATUS
// =====================================================================
confidence?.addEventListener("input", () => {
    document.getElementById("confidenceValue").textContent =
        Number(confidence.value).toFixed(2);
});

// =====================================================================
// INTERACTIVE VIRTUAL WALL BOX (DRAG & RESIZE OVER VIDEO PREVIEW)
// =====================================================================
let wallRect = { x1: 0.08, y1: 0.48, x2: 0.78, y2: 0.70 }; // Default normalized [0..1]

function syncWallBoxDOM() {
    const box = document.getElementById("wallBox");
    const coordsLabel = document.getElementById("wallCoordsDisplay");
    if (!box) return;

    box.style.left = `${wallRect.x1 * 100}%`;
    box.style.top = `${wallRect.y1 * 100}%`;
    box.style.width = `${(wallRect.x2 - wallRect.x1) * 100}%`;
    box.style.height = `${(wallRect.y2 - wallRect.y1) * 100}%`;

    if (coordsLabel) {
        coordsLabel.textContent =
            `X: ${Math.round(wallRect.x1 * 100)}%–${Math.round(wallRect.x2 * 100)}% · ` +
            `Y: ${Math.round(wallRect.y1 * 100)}%–${Math.round(wallRect.y2 * 100)}%`;
    }
}

function initWallEditor() {
    const stage = document.getElementById("wallStage");
    const box = document.getElementById("wallBox");
    const previewVideo = document.getElementById("wallPreviewVideo");
    const editorContainer = document.getElementById("wallEditorContainer");
    const resetBtn = document.getElementById("resetWallBoxBtn");

    if (!stage || !box || !fileInput) return;

    // Load video frame when user selects a file
    fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];
        if (!file) {
            editorContainer.hidden = true;
            return;
        }
        const objectUrl = URL.createObjectURL(file);
        previewVideo.src = objectUrl;
        previewVideo.onloadeddata = () => {
            previewVideo.currentTime = Math.min(0.5, (previewVideo.duration || 1) * 0.1);
            editorContainer.hidden = false;
            syncWallBoxDOM();
        };
    });

    resetBtn?.addEventListener("click", () => {
        wallRect = { x1: 0.08, y1: 0.48, x2: 0.78, y2: 0.70 };
        syncWallBoxDOM();
    });

    let dragMode = null; // "move" | "nw" | "ne" | "sw" | "se"
    let startPointer = { x: 0, y: 0 };
    let startRect = { ...wallRect };

    box.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const handle = e.target.dataset?.handle;
        dragMode = handle || "move";
        startPointer = { x: e.clientX, y: e.clientY };
        startRect = { ...wallRect };
        box.setPointerCapture(e.pointerId);
    });

    box.addEventListener("pointermove", (e) => {
        if (!dragMode) return;
        const bounds = stage.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;

        const dx = (e.clientX - startPointer.x) / bounds.width;
        const dy = (e.clientY - startPointer.y) / bounds.height;
        const minSize = 0.05; // Minimum 5% width/height

        if (dragMode === "move") {
            const w = startRect.x2 - startRect.x1;
            const h = startRect.y2 - startRect.y1;
            const nx1 = Math.max(0, Math.min(1 - w, startRect.x1 + dx));
            const ny1 = Math.max(0, Math.min(1 - h, startRect.y1 + dy));
            wallRect = { x1: nx1, y1: ny1, x2: nx1 + w, y2: ny1 + h };
        } else {
            let { x1, y1, x2, y2 } = startRect;
            if (dragMode.includes("w")) x1 = Math.max(0, Math.min(x2 - minSize, startRect.x1 + dx));
            if (dragMode.includes("e")) x2 = Math.min(1, Math.max(x1 + minSize, startRect.x2 + dx));
            if (dragMode.includes("n")) y1 = Math.max(0, Math.min(y2 - minSize, startRect.y1 + dy));
            if (dragMode.includes("s")) y2 = Math.min(1, Math.max(y1 + minSize, startRect.y2 + dy));
            wallRect = { x1, y1, x2, y2 };
        }
        syncWallBoxDOM();
    });

    box.addEventListener("pointerup", (e) => {
        if (dragMode) {
            dragMode = null;
            box.releasePointerCapture(e.pointerId);
        }
    });
}

initWallEditor();

async function checkModel() {
    const status = document.getElementById("modelStatus");
    try {
        const response = await fetch("/api/status");
        const data = await response.json();
        status.textContent = data.model_loaded ? `Model ready: ${data.model}` : "Model weights missing";
    } catch {
        status.textContent = "Backend unavailable";
    }
}

function addCell(row, value) {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.appendChild(cell);
}

function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString([], {
        year: "numeric", month: "short", day: "numeric",
        hour: "2-digit", minute: "2-digit"
    });
}

function numberValue(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function fillCrossingTable(crossings) {
    const tbody = document.getElementById("crossingRows");
    tbody.replaceChildren();
    const classNames = new Set([
        ...Object.keys(crossings.IN || {}),
        ...Object.keys(crossings.OUT || {})
    ]);
    for (const name of classNames) {
        const row = document.createElement("tr");
        addCell(row, name);
        addCell(row, crossings.IN?.[name] ?? 0);
        addCell(row, crossings.OUT?.[name] ?? 0);
        tbody.appendChild(row);
    }
}

// Helper: Render View (only for latest row) + Download (for all rows)
function buildVideoActionCell(resultUrl, isLatest) {
    const cell = document.createElement("td");
    if (!resultUrl) {
        cell.textContent = "Unavailable";
        return cell;
    }

    if (isLatest) {
        const viewLink = document.createElement("a");
        viewLink.className = "history-view-pill";
        viewLink.href = resultUrl;
        viewLink.target = "_blank";
        viewLink.rel = "noopener noreferrer";
        viewLink.textContent = "View ↗";
        cell.appendChild(viewLink);
    }

    const dlLink = document.createElement("a");
    dlLink.className = "history-download";
    dlLink.href = resultUrl;
    dlLink.download = "";
    dlLink.textContent = "Download";
    cell.appendChild(dlLink);

    return cell;
}

// Reusable Stacked Normal vs Pollen Bar Chart Renderer
function renderStackedComparisonList(containerId, items, emptyText) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.replaceChildren();

    if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "empty-analytics";
        empty.textContent = emptyText;
        container.appendChild(empty);
        return;
    }

    const maxTotal = Math.max(1, ...items.map(i => i.normal + i.pollen));

    for (const item of items) {
        const total = item.normal + item.pollen;
        const wrap = document.createElement("div");
        wrap.className = "comparison-item";

        const heading = document.createElement("div");
        heading.className = "comparison-heading";
        const name = document.createElement("span");
        name.className = "comparison-name";
        name.textContent = item.label;
        name.title = item.label;

        const value = document.createElement("strong");
        value.textContent = `${total.toLocaleString()} tracks`;
        heading.append(name, value);

        const track = document.createElement("div");
        track.className = "comparison-track";

        const normalBar = document.createElement("div");
        normalBar.className = "comparison-normal";
        normalBar.style.width = `${(item.normal / maxTotal) * 100}%`;

        const pollenBar = document.createElement("div");
        pollenBar.className = "comparison-pollen";
        pollenBar.style.width = `${(item.pollen / maxTotal) * 100}%`;

        track.append(normalBar, pollenBar);

        const legend = document.createElement("div");
        legend.className = "comparison-legend";
        const pollenRatio = total > 0 ? Math.round((item.pollen / total) * 100) : 0;
        legend.textContent = `Normal: ${item.normal.toLocaleString()}  ·  Pollen: ${item.pollen.toLocaleString()} (${pollenRatio}% pollen)`;

        wrap.append(heading, track, legend);
        container.appendChild(wrap);
    }
}

// =====================================================================
// ROLE UI INITIALIZATION
// =====================================================================
function applyRoleUI(profile) {
    activeProfile = profile;
    const role = (profile.role || "user").toLowerCase();
    const region = profile.region || "Vidarbha";
    const name = profile.full_name || profile.email?.split("@")[0] || "Beekeeper";

    document.getElementById("topbarUserName").textContent = name;
    document.getElementById("welcomeName").textContent = `, ${name}`;
    document.getElementById("userRegionDisplay").textContent = region;

    const initials = name.slice(0, 2).toUpperCase();
    document.getElementById("userAvatar").textContent = initials;

    const badge = document.getElementById("roleBadge");
    badge.className = `role-badge role-${role}`;
    badge.textContent = `${role.toUpperCase()} · ${region}`;

    const userNavGroup = document.getElementById("userNavGroup");
    const userSummaryGrid = document.getElementById("userSummaryGrid");
    const userWorkspaceWrapper = document.getElementById("userWorkspaceWrapper");
    const newAnalysisTopBtn = document.getElementById("newAnalysisTopBtn");
    const welcomeSubtitle = document.getElementById("welcomeSubtitle");

    const mgmtGroup = document.getElementById("managementNavGroup");
    const navMgr = document.getElementById("navManagerLink");
    const navAdm = document.getElementById("navAdminLink");
    const mgrPanel = document.getElementById("manager-panel");
    const admPanel = document.getElementById("admin-panel");

    if (role === "user") {
        userNavGroup.hidden = false;
        userSummaryGrid.hidden = false;
        userWorkspaceWrapper.hidden = false;
        newAnalysisTopBtn.hidden = false;
        mgmtGroup.hidden = true;
    } else {
        userNavGroup.hidden = true;
        userSummaryGrid.hidden = true;
        userWorkspaceWrapper.hidden = true;
        newAnalysisTopBtn.hidden = true;

        mgmtGroup.hidden = false;
        navMgr.hidden = false;
        mgrPanel.hidden = false;

        if (role === "manager") {
            welcomeSubtitle.textContent = `Regional oversight for ${region} beekeepers and their hives.`;
            document.getElementById("managerRegionTitle").textContent = region;
            navMgr.classList.add("active");
        } else if (role === "admin") {
            welcomeSubtitle.textContent = "Global administration across all regions, managers, beekeepers, and hives.";
            document.getElementById("managerRegionTitle").textContent = "All Regions (Overview)";
            navAdm.hidden = false;
            admPanel.hidden = false;
            navAdm.classList.add("active");
        }
    }
}

// =====================================================================
// USER HIVE MANAGEMENT (ADD / EDIT / REMOVE HIVES — COMPULSORY SELECTION)
// =====================================================================
function renderHives(autoSelectNewest = false) {
    const grid = document.getElementById("hivesGrid");
    const select = document.getElementById("selectedHive");
    if (!grid || !select) return;

    document.getElementById("totalHivesCount").textContent = userHives.length;

    const currentSelected = select.value;
    select.replaceChildren();

    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.disabled = true;
    defaultOpt.selected = true;
    defaultOpt.textContent = userHives.length
        ? "-- Select a Hive (Required) --"
        : "-- Create a Hive above before uploading --";
    select.appendChild(defaultOpt);

    for (const hive of userHives) {
        const opt = document.createElement("option");
        opt.value = hive.id;
        opt.textContent = hive.name;
        select.appendChild(opt);
    }

    if (autoSelectNewest && userHives.length) {
        select.value = userHives[0].id;
    } else if (currentSelected && userHives.some(h => h.id === currentSelected)) {
        select.value = currentSelected;
    } else if (userHives.length === 1) {
        select.value = userHives[0].id;
    }

    grid.replaceChildren();
    if (!userHives.length) {
        const empty = document.createElement("p");
        empty.className = "empty-analytics";
        empty.textContent = "No hives added yet. Create your first hive above—selecting a hive is required before analyzing a video.";
        grid.appendChild(empty);
        return;
    }

    for (const hive of userHives) {
        const runCount = myAnalyses.filter(a => a.hive_id === hive.id).length;
        const card = document.createElement("div");
        card.className = "hive-card";

        if (editingHiveId === hive.id) {
            const editTitle = document.createElement("h4");
            editTitle.textContent = "Edit Hive";
            editTitle.style.marginBottom = "10px";

            const nameEditInput = document.createElement("input");
            nameEditInput.type = "text";
            nameEditInput.className = "edit-hive-input";
            nameEditInput.value = hive.name;
            nameEditInput.placeholder = "Hive name";

            const noteEditInput = document.createElement("input");
            noteEditInput.type = "text";
            noteEditInput.className = "edit-hive-input";
            noteEditInput.value = hive.location_note || "";
            noteEditInput.placeholder = "Optional location or colony note";

            const btnRow = document.createElement("div");
            btnRow.style.display = "flex";
            btnRow.style.gap = "8px";
            btnRow.style.marginTop = "4px";

            const saveBtn = document.createElement("button");
            saveBtn.type = "button";
            saveBtn.className = "save-role-btn";
            saveBtn.textContent = "Save";
            saveBtn.addEventListener("click", () => updateHive(hive.id, nameEditInput.value, noteEditInput.value));

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "secondary-button";
            cancelBtn.style.padding = "5px 10px";
            cancelBtn.textContent = "Cancel";
            cancelBtn.addEventListener("click", () => {
                editingHiveId = null;
                renderHives();
            });

            btnRow.append(saveBtn, cancelBtn);
            card.append(editTitle, nameEditInput, noteEditInput, btnRow);
        } else {
            const top = document.createElement("div");
            top.className = "hive-card-top";
            const title = document.createElement("h4");
            title.textContent = hive.name;

            const actions = document.createElement("div");
            actions.className = "hive-card-actions";

            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "edit-hive-btn";
            editBtn.textContent = "Edit";
            editBtn.addEventListener("click", () => {
                editingHiveId = hive.id;
                renderHives();
            });

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "delete-hive-btn";
            delBtn.textContent = "Remove";
            delBtn.addEventListener("click", () => deleteHive(hive.id, hive.name));

            actions.append(editBtn, delBtn);
            top.append(title, actions);

            const note = document.createElement("p");
            note.textContent = hive.location_note || "No location note added.";

            const meta = document.createElement("div");
            meta.className = "hive-card-meta";
            const runsSpan = document.createElement("span");
            runsSpan.textContent = `${runCount} ${runCount === 1 ? "analysis" : "analyses"}`;
            const dateSpan = document.createElement("span");
            dateSpan.style.color = "var(--muted)";
            dateSpan.style.fontWeight = "400";
            dateSpan.textContent = new Date(hive.created_at).toLocaleDateString([], { month: "short", day: "numeric" });
            meta.append(runsSpan, dateSpan);

            card.append(top, note, meta);
        }

        grid.appendChild(card);
    }
}

async function loadHives(autoSelectNewest = false) {
    if (!activeProfile || activeProfile.role !== "user") return;
    try {
        const { data, error } = await window.supabaseClient
            .from("hives")
            .select("id, name, location_note, created_at")
            .eq("user_id", activeProfile.id)
            .order("created_at", { ascending: false });

        if (error) throw error;
        userHives = data || [];
        renderHives(autoSelectNewest);
    } catch (err) {
        console.error("Failed to load hives:", err);
        document.getElementById("hiveMessage").textContent = "Could not load hives.";
    }
}

document.getElementById("addHiveForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeProfile || activeProfile.role !== "user") return;
    const nameInput = document.getElementById("hiveNameInput");
    const noteInput = document.getElementById("hiveNoteInput");
    const hiveMsg = document.getElementById("hiveMessage");

    const name = nameInput.value.trim();
    const location_note = noteInput.value.trim();
    if (!name) return;

    hiveMsg.textContent = "Adding hive...";
    try {
        const { error } = await window.supabaseClient
            .from("hives")
            .insert({ user_id: activeProfile.id, name, location_note: location_note || null });

        if (error) throw error;
        nameInput.value = "";
        noteInput.value = "";
        hiveMsg.textContent = `Hive "${name}" added and selected for upload.`;
        await loadHives(true);
    } catch (err) {
        console.error("Add hive error:", err);
        hiveMsg.textContent = `Could not add hive: ${err.message}`;
    }
});

async function updateHive(hiveId, newName, newNote) {
    const trimmedName = newName.trim();
    const trimmedNote = newNote.trim();
    const hiveMsg = document.getElementById("hiveMessage");
    if (!trimmedName) {
        hiveMsg.textContent = "Hive name cannot be empty.";
        return;
    }

    hiveMsg.textContent = "Saving hive changes...";
    try {
        const { error } = await window.supabaseClient
            .from("hives")
            .update({ name: trimmedName, location_note: trimmedNote || null })
            .eq("id", hiveId);

        if (error) throw error;
        editingHiveId = null;
        hiveMsg.textContent = `Updated "${trimmedName}".`;
        await loadHives();
        renderHistory(myAnalyses);
    } catch (err) {
        console.error("Update hive error:", err);
        hiveMsg.textContent = `Could not update hive: ${err.message}`;
    }
}

async function deleteHive(hiveId, hiveName) {
    if (!confirm(`Remove "${hiveName}" from your workspace? Existing video analyses will remain in your history.`)) {
        return;
    }
    const hiveMsg = document.getElementById("hiveMessage");
    try {
        const { error } = await window.supabaseClient
            .from("hives")
            .delete()
            .eq("id", hiveId);

        if (error) throw error;
        hiveMsg.textContent = `Removed "${hiveName}".`;
        await loadHives();
        renderHistory(myAnalyses);
    } catch (err) {
        console.error("Delete hive error:", err);
        hiveMsg.textContent = `Could not remove hive: ${err.message}`;
    }
}

// =====================================================================
// USER PERSONAL ANALYTICS & HISTORY
// =====================================================================
async function saveAnalysis(data, fileName, hiveId, session) {
    const client = window.supabaseClient;
    const userId = session?.user?.id;
    if (!client || !userId) throw new Error("Your session is unavailable. Please sign in again.");
    if (!hiveId) throw new Error("A valid hive selection is required.");

    const record = {
        user_id: userId,
        hive_id: hiveId,
        video_name: fileName,
        processed_frames: Number(data.processed_frames || 0),
        source_frames: Number(data.source_frames || 0),
        processing_seconds: Number(data.processing_seconds || 0),
        processing_fps: Number(data.processing_fps || 0),
        unique_tracks_seen: Number(data.unique_tracks_seen || 0),
        detection_totals: data.detection_totals_across_frames || {},
        unique_tracks_by_class: data.unique_tracks_by_class || {},
        crossings: data.crossings || {},
        result_url: data.result_url || null,
        note: data.note || null
    };

    const { error } = await client.from("video_analyses").insert(record);
    if (error) throw error;
}

function renderDistributionInto(containerId, records, emptyText = "No tracked bees recorded yet.") {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.replaceChildren();
    const totals = { "Normal bees": 0, "Pollen bees": 0 };
    for (const record of records) {
        const classes = record.unique_tracks_by_class || {};
        for (const [name, count] of Object.entries(classes)) {
            totals[name] = (totals[name] || 0) + numberValue(count);
        }
    }
    const total = Object.values(totals).reduce((sum, count) => sum + count, 0);
    if (!total) {
        const empty = document.createElement("p");
        empty.className = "empty-analytics";
        empty.textContent = emptyText;
        container.appendChild(empty);
        return;
    }

    for (const [name, count] of Object.entries(totals)) {
        const row = document.createElement("div");
        row.className = "distribution-row";
        const label = document.createElement("div");
        label.className = "distribution-label";
        const title = document.createElement("span");
        title.textContent = name;
        const value = document.createElement("strong");
        value.textContent = `${count.toLocaleString()} · ${Math.round(count / total * 100)}%`;
        label.append(title, value);
        const track = document.createElement("div");
        track.className = "distribution-track";
        const fill = document.createElement("div");
        fill.className = `distribution-fill${name === "Pollen bees" ? " pollen" : ""}`;
        fill.style.width = `${Math.max(0, count / total * 100)}%`;
        track.appendChild(fill);
        row.append(label, track);
        container.appendChild(row);
    }
}

function renderActivity(records) {
    const container = document.getElementById("activityChart");
    if (!container) return;
    container.replaceChildren();
    const recent = [...records].slice(0, 7).reverse();
    if (!recent.length) {
        const empty = document.createElement("p");
        empty.className = "empty-analytics";
        empty.textContent = "Your saved analyses will appear here.";
        container.appendChild(empty);
        return;
    }
    const max = Math.max(1, ...recent.map(item => numberValue(item.unique_tracks_seen)));
    for (const record of recent) {
        const wrap = document.createElement("div");
        wrap.className = "activity-bar-wrap";
        const value = document.createElement("span");
        value.className = "activity-value";
        value.textContent = numberValue(record.unique_tracks_seen).toLocaleString();
        const bar = document.createElement("div");
        bar.className = "activity-bar";
        bar.style.height = `${Math.max(4, numberValue(record.unique_tracks_seen) / max * 84)}px`;
        bar.title = `${record.video_name}: ${record.unique_tracks_seen} tracks`;
        const label = document.createElement("span");
        label.className = "activity-label";
        label.textContent = new Date(record.created_at).toLocaleDateString([], { month: "short", day: "numeric" });
        wrap.append(value, bar, label);
        container.appendChild(wrap);
    }
}

function getHiveNameById(hiveId) {
    if (!hiveId) return "Unassigned";
    const found = userHives.find(h => h.id === hiveId);
    return found ? found.name : "Removed Hive";
}

function renderHistory(records) {
    const tbody = document.getElementById("historyRows");
    if (!tbody) return;
    const search = (document.getElementById("historySearch")?.value || "").trim().toLowerCase();
    const latestRecordId = records.length ? records[0].id : null;

    const filtered = records.filter(record => {
        const vName = String(record.video_name || "").toLowerCase();
        const hName = getHiveNameById(record.hive_id).toLowerCase();
        return vName.includes(search) || hName.includes(search);
    });

    tbody.replaceChildren();
    if (!filtered.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 6;
        cell.className = "empty-analytics";
        cell.textContent = records.length ? "No matching records." : "No saved analyses yet. Process a video to create your first record.";
        row.appendChild(cell);
        tbody.appendChild(row);
        return;
    }

    for (const record of filtered) {
        const row = document.createElement("tr");
        addCell(row, formatDate(record.created_at));
        addCell(row, getHiveNameById(record.hive_id));

        const nameCell = document.createElement("td");
        const name = document.createElement("span");
        name.className = "history-file";
        name.textContent = record.video_name || "Untitled video";
        name.title = name.textContent;
        nameCell.appendChild(name);
        row.appendChild(nameCell);

        addCell(row, numberValue(record.unique_tracks_seen).toLocaleString());

        const normal = numberValue(record.unique_tracks_by_class?.["Normal bees"]);
        const pollen = numberValue(record.unique_tracks_by_class?.["Pollen bees"]);
        addCell(row, `${normal} N / ${pollen} P`);

        const isLatest = record.id === latestRecordId;
        row.appendChild(buildVideoActionCell(record.result_url, isLatest));
        tbody.appendChild(row);
    }
}

function renderPersonalAnalytics(records) {
    myAnalyses = records;
    const totalTracks = records.reduce((sum, item) => sum + numberValue(item.unique_tracks_seen), 0);
    const normal = records.reduce((sum, item) => sum + numberValue(item.unique_tracks_by_class?.["Normal bees"]), 0);
    const pollen = records.reduce((sum, item) => sum + numberValue(item.unique_tracks_by_class?.["Pollen bees"]), 0);

    document.getElementById("totalAnalyses").textContent = records.length.toLocaleString();
    document.getElementById("analyticsTotal").textContent = records.length.toLocaleString();
    document.getElementById("analyticsTracks").textContent = totalTracks.toLocaleString();
    document.getElementById("analyticsNormal").textContent = normal.toLocaleString();
    document.getElementById("analyticsPollen").textContent = pollen.toLocaleString();

    renderDistributionInto("classDistribution", records);
    renderActivity(records);
    renderHives();
    renderHistory(records);
}

async function loadAnalytics() {
    if (!activeProfile || activeProfile.role !== "user") return;
    const status = document.getElementById("analyticsMessage");
    status.textContent = "Loading your saved analytics...";
    try {
        const { data, error } = await window.supabaseClient
            .from("video_analyses")
            .select("id, hive_id, created_at, video_name, processed_frames, source_frames, processing_seconds, processing_fps, unique_tracks_seen, detection_totals, unique_tracks_by_class, crossings, result_url, note")
            .eq("user_id", activeProfile.id)
            .order("created_at", { ascending: false })
            .limit(100);

        if (error) throw error;
        renderPersonalAnalytics(data || []);
        status.textContent = data?.length
            ? `Showing ${data.length} most recent saved analyses.`
            : "No saved analyses yet. Your next completed video will appear here.";
    } catch (error) {
        console.error("Analytics load failed:", error);
        status.textContent = `Could not load analytics: ${error.message || "Unknown error"}`;
    }
}

// =====================================================================
// REGIONS & ADMIN "ADD MANAGER" TOOLS
// =====================================================================
async function loadRegionsList() {
    try {
        const { data, error } = await window.supabaseClient
            .from("regions")
            .select("id, name")
            .order("name", { ascending: true });

        if (error) throw error;
        availableRegions = data || [];
        renderRegionBadges();
    } catch (err) {
        console.error("Failed to load regions list:", err);
    }
}

function renderRegionBadges() {
    const container = document.getElementById("activeRegionsBadges");
    if (!container) return;
    container.replaceChildren();
    for (const reg of availableRegions) {
        const badge = document.createElement("span");
        badge.className = "step-pill";
        badge.textContent = reg.name;
        container.appendChild(badge);
    }
}

document.getElementById("addRegionForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeProfile || activeProfile.role !== "admin") return;
    const input = document.getElementById("newRegionInput");
    const statusEl = document.getElementById("regionStatusMessage");
    const regionName = input.value.trim();
    if (!regionName) return;

    statusEl.textContent = `Adding region "${regionName}"...`;
    try {
        const { error } = await window.supabaseClient
            .from("regions")
            .insert({ name: regionName, created_by: activeProfile.id });

        if (error) throw error;
        input.value = "";
        statusEl.textContent = `Region "${regionName}" added and is now live on the registration page.`;
        await loadManagementData();
    } catch (err) {
        console.error("Add region failed:", err);
        statusEl.textContent = err.message?.includes("duplicate")
            ? `"${regionName}" already exists.`
            : `Could not add region: ${err.message}`;
    }
});

document.getElementById("promoteManagerForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeProfile || activeProfile.role !== "admin") return;
    const userSelect = document.getElementById("promoteUserSelect");
    const regionSelect = document.getElementById("promoteRegionSelect");
    const msgEl = document.getElementById("promoteManagerMsg");

    const targetUserId = userSelect.value;
    const targetRegion = regionSelect.value;
    if (!targetUserId || !targetRegion) return;

    msgEl.textContent = "Assigning Manager role...";
    try {
        const { error } = await window.supabaseClient
            .from("profiles")
            .update({ role: "manager", region: targetRegion })
            .eq("id", targetUserId);

        if (error) throw error;
        msgEl.textContent = `Successfully assigned as Manager for ${targetRegion}.`;
        await loadManagementData();
    } catch (err) {
        console.error("Promote manager error:", err);
        msgEl.textContent = `Failed to assign manager: ${err.message}`;
    }
});

// =====================================================================
// LEVEL 2 & 3: MANAGER & ADMIN DATA + CHARTS + USER/HIVE FILTERING
// =====================================================================
async function loadManagementData() {
    if (!activeProfile) return;
    const role = (activeProfile.role || "user").toLowerCase();
    if (role !== "manager" && role !== "admin") return;

    const client = window.supabaseClient;
    try {
        if (role === "admin") {
            await loadRegionsList();
        }

        const [profilesRes, hivesRes, analysesRes] = await Promise.all([
            client.from("profiles").select("id, email, full_name, role, region, created_at").order("created_at", { ascending: false }),
            client.from("hives").select("id, user_id, name, location_note, created_at"),
            client.from("video_analyses").select("id, user_id, hive_id, created_at, video_name, processed_frames, source_frames, processing_seconds, processing_fps, unique_tracks_seen, unique_tracks_by_class, result_url").order("created_at", { ascending: false }).limit(200)
        ]);

        if (profilesRes.error) throw profilesRes.error;
        if (hivesRes.error) throw hivesRes.error;
        if (analysesRes.error) throw analysesRes.error;

        mgmtProfiles = profilesRes.data || [];
        mgmtHives = hivesRes.data || [];
        mgmtAnalyses = analysesRes.data || [];

        populateFilterDropdowns();
        renderManagerHub();

        if (role === "admin") {
            renderAdminConsole();
        }
    } catch (err) {
        console.error("Failed to load management data:", err);
    }
}

function populateFilterDropdowns() {
    const beekeepers = mgmtProfiles.filter(p => p.role === "user");
    const beekeeperMap = Object.fromEntries(beekeepers.map(b => [b.id, b]));
    const userHivesOnly = mgmtHives.filter(h => beekeeperMap[h.user_id]);

    const mgrUserSel = document.getElementById("mgrUserFilter");
    const mgrHiveSel = document.getElementById("mgrHiveFilter");
    if (mgrUserSel && mgrHiveSel) {
        const prevUser = mgrUserSel.value;
        mgrUserSel.replaceChildren();
        const allU = document.createElement("option");
        allU.value = "";
        allU.textContent = "All Regional Beekeepers";
        mgrUserSel.appendChild(allU);

        for (const u of beekeepers) {
            const opt = document.createElement("option");
            opt.value = u.id;
            opt.textContent = `${u.full_name || u.email} (${u.email})`;
            mgrUserSel.appendChild(opt);
        }
        mgrUserSel.value = prevUser;
        updateHiveDropdownForUser(mgrHiveSel, userHivesOnly, beekeeperMap, mgrUserSel.value, "All Hives");
    }

    const admUserSel = document.getElementById("admUserFilter");
    const admHiveSel = document.getElementById("admHiveFilter");
    if (admUserSel && admHiveSel) {
        const prevAdmUser = admUserSel.value;
        admUserSel.replaceChildren();
        const allAdmU = document.createElement("option");
        allAdmU.value = "";
        allAdmU.textContent = "All Users (Global)";
        admUserSel.appendChild(allAdmU);

        for (const u of beekeepers) {
            const opt = document.createElement("option");
            opt.value = u.id;
            opt.textContent = `${u.full_name || u.email} — ${u.region}`;
            admUserSel.appendChild(opt);
        }
        admUserSel.value = prevAdmUser;
        updateHiveDropdownForUser(admHiveSel, userHivesOnly, beekeeperMap, admUserSel.value, "All User Hives");
    }
}

function updateHiveDropdownForUser(hiveSelectEl, allUserHives, beekeeperMap, selectedUserId, defaultLabel) {
    const prevHive = hiveSelectEl.value;
    hiveSelectEl.replaceChildren();

    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = defaultLabel;
    hiveSelectEl.appendChild(defaultOpt);

    const visibleHives = selectedUserId
        ? allUserHives.filter(h => h.user_id === selectedUserId)
        : allUserHives;

    for (const h of visibleHives) {
        const owner = beekeeperMap[h.user_id];
        const opt = document.createElement("option");
        opt.value = h.id;
        opt.textContent = selectedUserId
            ? h.name
            : `${h.name} (${owner?.full_name || owner?.email || "User"})`;
        hiveSelectEl.appendChild(opt);
    }

    if (visibleHives.some(h => h.id === prevHive)) {
        hiveSelectEl.value = prevHive;
    } else {
        hiveSelectEl.value = "";
    }
}

document.getElementById("mgrUserFilter")?.addEventListener("change", () => {
    const beekeepers = mgmtProfiles.filter(p => p.role === "user");
    const beekeeperMap = Object.fromEntries(beekeepers.map(b => [b.id, b]));
    const userHivesOnly = mgmtHives.filter(h => beekeeperMap[h.user_id]);
    updateHiveDropdownForUser(
        document.getElementById("mgrHiveFilter"),
        userHivesOnly,
        beekeeperMap,
        document.getElementById("mgrUserFilter").value,
        "All Hives"
    );
    renderManagerHub();
});
document.getElementById("mgrHiveFilter")?.addEventListener("change", renderManagerHub);
document.getElementById("mgrResetFiltersBtn")?.addEventListener("click", () => {
    document.getElementById("mgrUserFilter").value = "";
    populateFilterDropdowns();
    renderManagerHub();
});

document.getElementById("admUserFilter")?.addEventListener("change", () => {
    const beekeepers = mgmtProfiles.filter(p => p.role === "user");
    const beekeeperMap = Object.fromEntries(beekeepers.map(b => [b.id, b]));
    const userHivesOnly = mgmtHives.filter(h => beekeeperMap[h.user_id]);
    updateHiveDropdownForUser(
        document.getElementById("admHiveFilter"),
        userHivesOnly,
        beekeeperMap,
        document.getElementById("admUserFilter").value,
        "All User Hives"
    );
    renderAdminConsole();
});
document.getElementById("admHiveFilter")?.addEventListener("change", renderAdminConsole);
document.getElementById("admResetFiltersBtn")?.addEventListener("click", () => {
    document.getElementById("admUserFilter").value = "";
    populateFilterDropdowns();
    renderAdminConsole();
});
document.getElementById("admUserFilter")?.addEventListener("change", () => {
    adminLogsVisibleLimit = 5;
});
document.getElementById("admHiveFilter")?.addEventListener("change", () => {
    adminLogsVisibleLimit = 5;
});
document.getElementById("admResetFiltersBtn")?.addEventListener("click", () => {
    adminLogsVisibleLimit = 5;
    const searchEl = document.getElementById("adminLogsSearch");
    if (searchEl) searchEl.value = "";
});
document.getElementById("refreshAdminBtn")?.addEventListener("click", () => {
    adminLogsVisibleLimit = 5;
});
document.getElementById("adminLogsSearch")?.addEventListener("input", () => {
    adminLogsVisibleLimit = 5;
    renderAdminConsole();
});
document.getElementById("adminLoadMoreLogsBtn")?.addEventListener("click", () => {
    adminLogsVisibleLimit += 10;
    renderAdminConsole();
});

function renderManagerHub() {
    const selectedUserId = document.getElementById("mgrUserFilter")?.value || "";
    const selectedHiveId = document.getElementById("mgrHiveFilter")?.value || "";

    let beekeepers = mgmtProfiles.filter(p => p.role === "user");
    if (selectedUserId) {
        beekeepers = beekeepers.filter(p => p.id === selectedUserId);
    }

    const beekeeperIds = new Set(beekeepers.map(b => b.id));
    let filteredHives = mgmtHives.filter(h => beekeeperIds.has(h.user_id));
    if (selectedHiveId) {
        filteredHives = filteredHives.filter(h => h.id === selectedHiveId);
    }

    let filteredAnalyses = mgmtAnalyses.filter(a => beekeeperIds.has(a.user_id));
    if (selectedHiveId) {
        filteredAnalyses = filteredAnalyses.filter(a => a.hive_id === selectedHiveId);
    }

    let totalNormal = 0;
    let totalPollen = 0;
    for (const a of filteredAnalyses) {
        totalNormal += numberValue(a.unique_tracks_by_class?.["Normal bees"]);
        totalPollen += numberValue(a.unique_tracks_by_class?.["Pollen bees"]);
    }
    const totalBees = totalNormal + totalPollen;
    const pollenPct = totalBees > 0 ? Math.round((totalPollen / totalBees) * 100) : 0;

    document.getElementById("mgrTotalUsers").textContent = beekeepers.length.toLocaleString();
    document.getElementById("mgrTotalHives").textContent = filteredHives.length.toLocaleString();
    document.getElementById("mgrTotalRuns").textContent = filteredAnalyses.length.toLocaleString();
    document.getElementById("mgrPollenRatio").textContent = `${pollenPct}%`;

    // Manager Charts
    renderDistributionInto("mgrClassDistribution", filteredAnalyses, "No regional bee tracks under current filter.");

    const beekeeperChartItems = beekeepers.map(user => {
        const uRuns = filteredAnalyses.filter(a => a.user_id === user.id);
        return {
            label: user.full_name || user.email,
            normal: uRuns.reduce((s, a) => s + numberValue(a.unique_tracks_by_class?.["Normal bees"]), 0),
            pollen: uRuns.reduce((s, a) => s + numberValue(a.unique_tracks_by_class?.["Pollen bees"]), 0)
        };
    }).filter(item => (item.normal + item.pollen) > 0)
      .sort((a, b) => (b.normal + b.pollen) - (a.normal + a.pollen))
      .slice(0, 6);

    renderStackedComparisonList(
        "mgrBeekeeperChart",
        beekeeperChartItems,
        "No regional beekeeper activity recorded yet."
    );

    // 1. Beekeepers Table
    const tbody = document.getElementById("managerUsersRows");
    tbody.replaceChildren();

    if (!beekeepers.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 6;
        cell.className = "empty-analytics";
        cell.textContent = "No beekeepers match the selected filter.";
        row.appendChild(cell);
        tbody.appendChild(row);
    } else {
        for (const user of beekeepers) {
            const uHives = filteredHives.filter(h => h.user_id === user.id);
            const uRuns = filteredAnalyses.filter(a => a.user_id === user.id);
            const uNormal = uRuns.reduce((s, a) => s + numberValue(a.unique_tracks_by_class?.["Normal bees"]), 0);
            const uPollen = uRuns.reduce((s, a) => s + numberValue(a.unique_tracks_by_class?.["Pollen bees"]), 0);
            const lastRun = uRuns.length ? formatDate(uRuns[0].created_at) : "Never";

            const row = document.createElement("tr");
            addCell(row, user.full_name || "—");
            addCell(row, user.email);
            addCell(row, `${uHives.length} (${uHives.map(h => h.name).join(", ") || "None"})`);
            addCell(row, uRuns.length.toLocaleString());
            addCell(row, `${uNormal} N / ${uPollen} P`);
            addCell(row, lastRun);
            tbody.appendChild(row);
        }
    }

    // 2. Regional Video Analyses Table
    const runsBody = document.getElementById("managerAnalysesRows");
    runsBody.replaceChildren();
    if (!filteredAnalyses.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 6;
        cell.className = "empty-analytics";
        cell.textContent = "No video analyses match the selected filter.";
        row.appendChild(cell);
        runsBody.appendChild(row);
        return;
    }

    const profileMap = Object.fromEntries(mgmtProfiles.map(p => [p.id, p]));
    const hiveMap = Object.fromEntries(mgmtHives.map(h => [h.id, h.name]));
    const latestRunId = filteredAnalyses[0].id;

    for (const run of filteredAnalyses) {
        const owner = profileMap[run.user_id] || {};
        const normal = numberValue(run.unique_tracks_by_class?.["Normal bees"]);
        const pollen = numberValue(run.unique_tracks_by_class?.["Pollen bees"]);

        const row = document.createElement("tr");
        addCell(row, formatDate(run.created_at));
        addCell(row, owner.full_name || owner.email || "Unknown");
        addCell(row, run.hive_id ? (hiveMap[run.hive_id] || "Removed") : "Unassigned");
        addCell(row, run.video_name || "Untitled");
        addCell(row, `${run.unique_tracks_seen} (${normal}N / ${pollen}P)`);
        row.appendChild(buildVideoActionCell(run.result_url, run.id === latestRunId));
        runsBody.appendChild(row);
    }
}

function renderAdminPerformanceChart(analyses) {
    const container = document.getElementById("admPerformanceChart");
    if (!container) return;
    container.replaceChildren();

    const recent = analyses.slice(0, 8).reverse();
    if (!recent.length) {
        const empty = document.createElement("p");
        empty.className = "empty-analytics";
        empty.textContent = "No processing runs recorded under the active filter.";
        container.appendChild(empty);
        return;
    }

    const maxSec = Math.max(1, ...recent.map(r => numberValue(r.processing_seconds)));
    const chartWrap = document.createElement("div");
    chartWrap.className = "activity-chart";
    chartWrap.style.minHeight = "140px";

    for (const run of recent) {
        const sec = numberValue(run.processing_seconds);
        const fps = numberValue(run.processing_fps);

        const barWrap = document.createElement("div");
        barWrap.className = "activity-bar-wrap";

        const valLabel = document.createElement("span");
        valLabel.className = "activity-value";
        valLabel.textContent = `${sec.toFixed(1)}s`;

        const bar = document.createElement("div");
        bar.className = "activity-bar";
        bar.style.height = `${Math.max(6, (sec / maxSec) * 90)}px`;
        bar.title = `${run.video_name}: ${sec.toFixed(1)}s (${fps.toFixed(1)} FPS)`;

        const nameLabel = document.createElement("span");
        nameLabel.className = "activity-label";
        nameLabel.textContent = run.video_name || "Video";
        nameLabel.title = `${run.video_name} · ${fps.toFixed(1)} FPS`;

        barWrap.append(valLabel, bar, nameLabel);
        chartWrap.appendChild(barWrap);
    }

    container.appendChild(chartWrap);
}

function renderAdminConsole() {
    const selectedUserId = document.getElementById("admUserFilter")?.value || "";
    const selectedHiveId = document.getElementById("admHiveFilter")?.value || "";

    const usersCount = mgmtProfiles.filter(p => p.role === "user").length;
    const managersCount = mgmtProfiles.filter(p => p.role === "manager").length;
    const adminsCount = mgmtProfiles.filter(p => p.role === "admin").length;

    const beekeeperIds = new Set(mgmtProfiles.filter(p => p.role === "user").map(p => p.id));
    let filteredHives = mgmtHives.filter(h => beekeeperIds.has(h.user_id));
    let filteredAnalyses = [...mgmtAnalyses];

    if (selectedUserId) {
        filteredHives = filteredHives.filter(h => h.user_id === selectedUserId);
        filteredAnalyses = filteredAnalyses.filter(a => a.user_id === selectedUserId);
    }
    if (selectedHiveId) {
        filteredHives = filteredHives.filter(h => h.id === selectedHiveId);
        filteredAnalyses = filteredAnalyses.filter(a => a.hive_id === selectedHiveId);
    }

    document.getElementById("admTotalUsers").textContent = mgmtProfiles.length.toLocaleString();
    document.getElementById("admRoleBreakdown").textContent = `${usersCount} Users · ${managersCount} Managers · ${adminsCount} Admins`;
    document.getElementById("admTotalHives").textContent = filteredHives.length.toLocaleString();
    document.getElementById("admTotalRuns").textContent = filteredAnalyses.length.toLocaleString();

    const avgFps = filteredAnalyses.length
        ? filteredAnalyses.reduce((s, a) => s + numberValue(a.processing_fps), 0) / filteredAnalyses.length
        : 0;
    const avgSec = filteredAnalyses.length
        ? filteredAnalyses.reduce((s, a) => s + numberValue(a.processing_seconds), 0) / filteredAnalyses.length
        : 0;

    document.getElementById("admAvgFps").textContent = `${avgFps.toFixed(1)} FPS`;
    document.getElementById("admAvgTime").textContent = `Avg ${avgSec.toFixed(1)}s / video`;

    const profileMap = Object.fromEntries(mgmtProfiles.map(p => [p.id, p]));
    const hiveMap = Object.fromEntries(mgmtHives.map(h => [h.id, h.name]));

    // -----------------------------------------------------------------
    // ADMIN PRIORITY CHARTS
    // -----------------------------------------------------------------
    // Chart 1: Regional Bee Activity Breakdown
    const regionAgg = {};
    for (const run of filteredAnalyses) {
        const owner = profileMap[run.user_id];
        const reg = owner?.region || "Unassigned";
        if (!regionAgg[reg]) regionAgg[reg] = { label: reg, normal: 0, pollen: 0 };
        regionAgg[reg].normal += numberValue(run.unique_tracks_by_class?.["Normal bees"]);
        regionAgg[reg].pollen += numberValue(run.unique_tracks_by_class?.["Pollen bees"]);
    }
    const regionalItems = Object.values(regionAgg)
        .filter(r => (r.normal + r.pollen) > 0)
        .sort((a, b) => (b.normal + b.pollen) - (a.normal + a.pollen));

    renderStackedComparisonList(
        "admRegionalChart",
        regionalItems,
        "No regional bee tracks recorded under the active filter."
    );

    // Chart 2: Beekeeper / Hive Output Breakdown
    const contributorAgg = {};
    for (const run of filteredAnalyses) {
        const owner = profileMap[run.user_id];
        const key = selectedUserId
            ? (run.hive_id ? (hiveMap[run.hive_id] || "Removed Hive") : "Unassigned")
            : (owner?.full_name || owner?.email || "Unknown");

        if (!contributorAgg[key]) contributorAgg[key] = { label: key, normal: 0, pollen: 0 };
        contributorAgg[key].normal += numberValue(run.unique_tracks_by_class?.["Normal bees"]);
        contributorAgg[key].pollen += numberValue(run.unique_tracks_by_class?.["Pollen bees"]);
    }
    const contributorItems = Object.values(contributorAgg)
        .filter(c => (c.normal + c.pollen) > 0)
        .sort((a, b) => (b.normal + b.pollen) - (a.normal + a.pollen))
        .slice(0, 6);

    renderStackedComparisonList(
        "admUserComparisonChart",
        contributorItems,
        "No contributor tracks recorded under the active filter."
    );

    // Chart 3: System Processing Runtime Bar Chart
    renderAdminPerformanceChart(filteredAnalyses);

    // -----------------------------------------------------------------
    // POPULATE "ADD / PROMOTE MANAGER" DROPDOWNS
    // -----------------------------------------------------------------
    const promoteUserSelect = document.getElementById("promoteUserSelect");
    const promoteRegionSelect = document.getElementById("promoteRegionSelect");
    const dynamicRegionNames = availableRegions.map(r => r.name);

    if (promoteUserSelect && promoteRegionSelect) {
        promoteUserSelect.replaceChildren();
        const uPlaceholder = document.createElement("option");
        uPlaceholder.value = "";
        uPlaceholder.textContent = "-- Select a Regular User to Promote --";
        promoteUserSelect.appendChild(uPlaceholder);

        for (const u of mgmtProfiles.filter(p => p.role === "user")) {
            const opt = document.createElement("option");
            opt.value = u.id;
            opt.textContent = `${u.full_name || u.email} (${u.email} · ${u.region})`;
            promoteUserSelect.appendChild(opt);
        }

        promoteRegionSelect.replaceChildren();
        const rPlaceholder = document.createElement("option");
        rPlaceholder.value = "";
        rPlaceholder.textContent = "-- Select Region to Manage --";
        promoteRegionSelect.appendChild(rPlaceholder);

        for (const reg of dynamicRegionNames) {
            const opt = document.createElement("option");
            opt.value = reg;
            opt.textContent = reg;
            promoteRegionSelect.appendChild(opt);
        }
    }

    // User & Manager Directory Table
    const usersBody = document.getElementById("adminUsersRows");
    usersBody.replaceChildren();

    const regionsList = ["All Regions", ...new Set(dynamicRegionNames)];
    const rolesList = ["user", "manager", "admin"];

    for (const account of mgmtProfiles) {
        const row = document.createElement("tr");
        addCell(row, account.full_name || "—");
        addCell(row, account.email);

        const roleCell = document.createElement("td");
        const roleSelect = document.createElement("select");
        roleSelect.className = "inline-select";
        for (const r of rolesList) {
            const opt = document.createElement("option");
            opt.value = r;
            opt.textContent = r.toUpperCase();
            if (account.role === r) opt.selected = true;
            roleSelect.appendChild(opt);
        }
        roleCell.appendChild(roleSelect);
        row.appendChild(roleCell);

        const regionCell = document.createElement("td");
        const regionSelect = document.createElement("select");
        regionSelect.className = "inline-select";
        for (const reg of regionsList) {
            const opt = document.createElement("option");
            opt.value = reg;
            opt.textContent = reg;
            if (account.region === reg) opt.selected = true;
            regionSelect.appendChild(opt);
        }
        regionCell.appendChild(regionSelect);
        row.appendChild(regionCell);

        const accHives = account.role === "user"
            ? mgmtHives.filter(h => h.user_id === account.id).length
            : 0;
        const accRuns = mgmtAnalyses.filter(a => a.user_id === account.id).length;
        addCell(row, account.role === "user" ? accHives.toLocaleString() : "N/A");
        addCell(row, account.role === "user" ? accRuns.toLocaleString() : "N/A");

        const actionCell = document.createElement("td");
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "save-role-btn";
        saveBtn.textContent = "Update";
        saveBtn.addEventListener("click", async () => {
            const adminStatus = document.getElementById("adminStatusMessage");
            saveBtn.disabled = true;
            adminStatus.textContent = `Updating ${account.email}...`;
            try {
                const { error } = await window.supabaseClient
                    .from("profiles")
                    .update({ role: roleSelect.value, region: regionSelect.value })
                    .eq("id", account.id);

                if (error) throw error;
                adminStatus.textContent = `Updated ${account.email} to ${roleSelect.value.toUpperCase()} (${regionSelect.value}).`;
                await loadManagementData();
            } catch (err) {
                console.error("Role update failed:", err);
                adminStatus.textContent = `Update failed: ${err.message}`;
            } finally {
                saveBtn.disabled = false;
            }
        });
        actionCell.appendChild(saveBtn);
        row.appendChild(actionCell);

        usersBody.appendChild(row);
    }

// Filtered Global Detailed Telemetry Logs (Search + Show 5 initially + Load 10 more)
    const logsBody = document.getElementById("adminGlobalLogsRows");
    const paginationWrap = document.getElementById("adminLogsPagination");
    const countInfoEl = document.getElementById("adminLogsCountInfo");
    const loadMoreBtn = document.getElementById("adminLoadMoreLogsBtn");
    const logSearchQuery = (document.getElementById("adminLogsSearch")?.value || "").trim().toLowerCase();

    logsBody.replaceChildren();

    const searchedAnalyses = filteredAnalyses.filter(log => {
        if (!logSearchQuery) return true;
        const owner = profileMap[log.user_id] || {};
        const userName = String(owner.full_name || owner.email || "").toLowerCase();
        const regionName = String(owner.region || "").toLowerCase();
        const hiveName = String(log.hive_id ? (hiveMap[log.hive_id] || "removed") : "unassigned").toLowerCase();
        const videoName = String(log.video_name || "").toLowerCase();

        return (
            userName.includes(logSearchQuery) ||
            regionName.includes(logSearchQuery) ||
            hiveName.includes(logSearchQuery) ||
            videoName.includes(logSearchQuery)
        );
    });

    if (!searchedAnalyses.length) {
        if (paginationWrap) paginationWrap.hidden = true;
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 9;
        cell.className = "empty-analytics";
        cell.textContent = "No analyses match the selected filter or search.";
        row.appendChild(cell);
        logsBody.appendChild(row);
        return;
    }

    const latestLogId = searchedAnalyses[0].id;
    const visibleLogs = searchedAnalyses.slice(0, adminLogsVisibleLimit);

    for (const log of visibleLogs) {
        const owner = profileMap[log.user_id] || {};
        const normal = numberValue(log.unique_tracks_by_class?.["Normal bees"]);
        const pollen = numberValue(log.unique_tracks_by_class?.["Pollen bees"]);

        const row = document.createElement("tr");
        addCell(row, formatDate(log.created_at));
        addCell(row, owner.full_name || owner.email || "Unknown");
        addCell(row, owner.region || "—");
        addCell(row, log.hive_id ? (hiveMap[log.hive_id] || "Removed") : "Unassigned");
        addCell(row, log.video_name || "Untitled");
        addCell(row, `${log.unique_tracks_seen} (${normal}N / ${pollen}P)`);
        addCell(row, `${log.processed_frames} / ${log.source_frames}`);
        addCell(row, `${numberValue(log.processing_fps).toFixed(1)} FPS (${numberValue(log.processing_seconds).toFixed(1)}s)`);
        row.appendChild(buildVideoActionCell(log.result_url, log.id === latestLogId));
        logsBody.appendChild(row);
    }

    if (paginationWrap && countInfoEl && loadMoreBtn) {
        paginationWrap.hidden = false;
        countInfoEl.textContent = `Showing ${visibleLogs.length} of ${searchedAnalyses.length} matching records`;
        const remaining = searchedAnalyses.length - visibleLogs.length;
        if (remaining > 0) {
            loadMoreBtn.hidden = false;
            loadMoreBtn.textContent = `Load ${Math.min(10, remaining)} more`;
        } else {
            loadMoreBtn.hidden = true;
        }
    }
}

document.getElementById("refreshAnalytics")?.addEventListener("click", loadAnalytics);
document.getElementById("refreshManagerBtn")?.addEventListener("click", loadManagementData);
document.getElementById("refreshAdminBtn")?.addEventListener("click", loadManagementData);
document.getElementById("historySearch")?.addEventListener("input", () => renderHistory(myAnalyses));

// =====================================================================
// USER VIDEO PROCESSING SUBMISSION (REQUIRES A SELECTED HIVE)
// =====================================================================
form?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!activeProfile || activeProfile.role !== "user") return;

    const selectedHiveId = document.getElementById("selectedHive")?.value || "";
    if (!selectedHiveId) {
        message.textContent = "Please select a hive (or create a new hive above) before processing a video.";
        document.getElementById("selectedHive")?.focus();
        return;
    }

    const file = fileInput.files[0];
    if (!file) {
        message.textContent = "Please select a video.";
        return;
    }

    const formData = new FormData();
    formData.append("video", file);
    formData.append("confidence", confidence.value);
    formData.append("wall_x1", wallRect.x1.toFixed(4));
    formData.append("wall_y1", wallRect.y1.toFixed(4));
    formData.append("wall_x2", wallRect.x2.toFixed(4));
    formData.append("wall_y2", wallRect.y2.toFixed(4));

    button.disabled = true;
    progressArea.hidden = false;
    results.hidden = true;
    message.textContent = "";
    document.getElementById("statusMessage").textContent =
        "Uploading and processing video. Longer videos may take some time.";

    try {
        await window.initializeSupabase();
        const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session) {
            window.location.replace("/login");
            return;
        }

        const response = await fetch("/api/process-video", {
            method: "POST",
            headers: { Authorization: `Bearer ${session.access_token}` },
            body: formData
        });
        const data = await response.json();

        if (!response.ok) {
            if (response.status === 401) {
                await window.supabaseClient.auth.signOut();
                window.location.replace("/login");
                return;
            }
            throw new Error(data.error || "Video processing failed.");
        }

        const viewNewTabEl = document.getElementById("viewResultNewTab");
        if (viewNewTabEl) viewNewTabEl.href = data.result_url;

        document.getElementById("downloadResult").href = data.result_url;
        document.getElementById("uniqueTracks").textContent = data.unique_tracks_seen ?? 0;
        document.getElementById("inCount").textContent =
            Object.values(data.crossings?.IN || {}).reduce((a, b) => a + b, 0);
        document.getElementById("outCount").textContent =
            Object.values(data.crossings?.OUT || {}).reduce((a, b) => a + b, 0);

        const classCounts = document.getElementById("classCounts");
        classCounts.replaceChildren();
        for (const [name, count] of Object.entries(data.unique_tracks_by_class || {})) {
            const item = document.createElement("p");
            item.textContent = `${name}: ${count}`;
            classCounts.appendChild(item);
        }
        fillCrossingTable(data.crossings || { IN: {}, OUT: {} });
        document.getElementById("analysisNote").textContent =
            `${data.note || ""} Frames processed: ${data.processed_frames ?? 0}.`;
        results.hidden = false;
        message.textContent = "Video processing completed.";

        try {
            await saveAnalysis(data, file.name, selectedHiveId, session);
            message.textContent = "Video processing completed and saved to your hive history.";
            await loadAnalytics();
        } catch (saveError) {
            console.error("Could not save analysis:", saveError);
            message.textContent = `Video processed successfully, but analytics could not be saved: ${saveError.message || "check Supabase table permissions"}`;
        }
    } catch (error) {
        message.textContent = error.message || "Video processing failed.";
    } finally {
        progressArea.hidden = true;
        button.disabled = false;
    }
});

// Boot sequence once auth-guard resolves profile
window.addEventListener("honeybee:profileReady", async (e) => {
    applyRoleUI(e.detail);
    if (e.detail.role === "user") {
        await loadHives();
        await loadAnalytics();
    } else {
        await loadManagementData();
    }
});

if (window.currentUserProfile) {
    applyRoleUI(window.currentUserProfile);
    if (window.currentUserProfile.role === "user") {
        loadHives().then(() => loadAnalytics());
    } else {
        loadManagementData();
    }
}

checkModel();