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
let myAnalyses = [];
let availableRegions = [];

confidence.addEventListener("input", () => {
    document.getElementById("confidenceValue").textContent =
        Number(confidence.value).toFixed(2);
});

linePosition.addEventListener("input", () => {
    document.getElementById("lineValue").textContent = `${linePosition.value}%`;
});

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

// =====================================================================
// ROLE UI INITIALIZATION
// =====================================================================
function applyRoleUI(profile) {
    activeProfile = profile;
    const role = (profile.role || "user").toLowerCase();
    const region = profile.region || "Vidarbha";
    const name = profile.full_name || profile.email?.split("@")[0] || "Beekeeper";

    // Header & Welcome Personalization
    document.getElementById("topbarUserName").textContent = name;
    document.getElementById("welcomeName").textContent = `, ${name}`;
    document.getElementById("userRegionDisplay").textContent = region;

    const initials = name.slice(0, 2).toUpperCase();
    document.getElementById("userAvatar").textContent = initials;

    const badge = document.getElementById("roleBadge");
    badge.className = `role-badge role-${role}`;
    badge.textContent = `${role.toUpperCase()} · ${region}`;

    // Show/Hide Role Panels & Advanced Telemetry
    const mgmtGroup = document.getElementById("managementNavGroup");
    const navMgr = document.getElementById("navManagerLink");
    const navAdm = document.getElementById("navAdminLink");
    const mgrPanel = document.getElementById("manager-panel");
    const admPanel = document.getElementById("admin-panel");
    const advancedCharts = document.querySelectorAll(".advanced-telemetry");

    if (role === "manager" || role === "admin") {
        mgmtGroup.hidden = false;
        navMgr.hidden = false;
        mgrPanel.hidden = false;
        document.getElementById("managerRegionTitle").textContent =
            role === "admin" ? "All Regions (Global View)" : region;
        advancedCharts.forEach(el => { el.hidden = false; });
    }

    if (role === "admin") {
        navAdm.hidden = false;
        admPanel.hidden = false;
    }
}

// =====================================================================
// HIVE MANAGEMENT (ADD / REMOVE / SELECT HIVES)
// =====================================================================
function renderHives() {
    const grid = document.getElementById("hivesGrid");
    const select = document.getElementById("selectedHive");
    document.getElementById("totalHivesCount").textContent = userHives.length;

    // Update dropdown in video form
    const currentSelected = select.value;
    select.replaceChildren();
    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = userHives.length
        ? "-- Select a Hive (Optional) --"
        : "-- No hives created yet (add one above) --";
    select.appendChild(defaultOpt);

    for (const hive of userHives) {
        const opt = document.createElement("option");
        opt.value = hive.id;
        opt.textContent = hive.name;
        select.appendChild(opt);
    }
    if (currentSelected) select.value = currentSelected;

    // Render hive cards
    grid.replaceChildren();
    if (!userHives.length) {
        const empty = document.createElement("p");
        empty.className = "empty-analytics";
        empty.textContent = "No hives added yet. Create your first hive above to group your video analyses.";
        grid.appendChild(empty);
        return;
    }

    for (const hive of userHives) {
        const runCount = myAnalyses.filter(a => a.hive_id === hive.id).length;

        const card = document.createElement("div");
        card.className = "hive-card";

        const top = document.createElement("div");
        top.className = "hive-card-top";
        const title = document.createElement("h4");
        title.textContent = hive.name;

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "delete-hive-btn";
        delBtn.textContent = "Remove";
        delBtn.addEventListener("click", () => deleteHive(hive.id, hive.name));

        top.append(title, delBtn);

        const note = document.createElement("p");
        note.textContent = hive.location_note || "No location note added.";

        const meta = document.createElement("div");
        meta.className = "hive-card-meta";
        const runsSpan = document.createElement("span");
        runsSpan.textContent = `${runCount} ${runCount === 1 ? "analysis" : "analyses"}`;
        const dateSpan = document.createElement("span");
        dateSpan.style.color = "#879890";
        dateSpan.style.fontWeight = "400";
        dateSpan.textContent = new Date(hive.created_at).toLocaleDateString([], { month: "short", day: "numeric" });
        meta.append(runsSpan, dateSpan);

        card.append(top, note, meta);
        grid.appendChild(card);
    }
}

async function loadHives() {
    if (!activeProfile) return;
    try {
        const { data, error } = await window.supabaseClient
            .from("hives")
            .select("id, name, location_note, created_at")
            .eq("user_id", activeProfile.id)
            .order("created_at", { ascending: false });

        if (error) throw error;
        userHives = data || [];
        renderHives();
    } catch (err) {
        console.error("Failed to load hives:", err);
        document.getElementById("hiveMessage").textContent = "Could not load hives.";
    }
}

document.getElementById("addHiveForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeProfile) return;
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
        hiveMsg.textContent = `Hive "${name}" added.`;
        await loadHives();
    } catch (err) {
        console.error("Add hive error:", err);
        hiveMsg.textContent = `Could not add hive: ${err.message}`;
    }
});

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
// SAVE & RENDER USER ANALYTICS
// =====================================================================
async function saveAnalysis(data, fileName, hiveId, session) {
    const client = window.supabaseClient;
    const userId = session?.user?.id;
    if (!client || !userId) throw new Error("Your session is unavailable. Please sign in again.");

    const record = {
        user_id: userId,
        hive_id: hiveId || null,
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

function renderDistribution(records) {
    const container = document.getElementById("classDistribution");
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
        empty.textContent = "No tracked bees recorded yet.";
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

function renderVideoComparison(records) {
    const container = document.getElementById("videoComparisonChart");
    if (!container) return;
    container.replaceChildren();
    const recent = [...records].slice(0, 6).reverse();
    if (!recent.length) {
        const empty = document.createElement("p");
        empty.className = "empty-analytics";
        empty.textContent = "Saved video comparisons will appear here.";
        container.appendChild(empty);
        return;
    }

    const max = Math.max(1, ...recent.map(record => {
        const classes = record.unique_tracks_by_class || {};
        return numberValue(classes["Normal bees"]) + numberValue(classes["Pollen bees"]);
    }));

    for (const record of recent) {
        const classes = record.unique_tracks_by_class || {};
        const normal = numberValue(classes["Normal bees"]);
        const pollen = numberValue(classes["Pollen bees"]);
        const total = normal + pollen;
        const item = document.createElement("div");
        item.className = "comparison-item";
        const heading = document.createElement("div");
        heading.className = "comparison-heading";
        const name = document.createElement("span");
        name.className = "comparison-name";
        name.textContent = record.video_name || "Untitled video";
        const value = document.createElement("strong");
        value.textContent = `${total.toLocaleString()} tracks`;
        heading.append(name, value);
        const track = document.createElement("div");
        track.className = "comparison-track";
        const normalBar = document.createElement("div");
        normalBar.className = "comparison-normal";
        normalBar.style.width = `${normal / max * 100}%`;
        const pollenBar = document.createElement("div");
        pollenBar.className = "comparison-pollen";
        pollenBar.style.width = `${pollen / max * 100}%`;
        track.append(normalBar, pollenBar);
        const legend = document.createElement("div");
        legend.className = "comparison-legend";
        legend.textContent = `Normal ${normal.toLocaleString()}  ·  Pollen ${pollen.toLocaleString()}`;
        item.append(heading, track, legend);
        container.appendChild(item);
    }
}

function renderPerformance(records) {
    const container = document.getElementById("performanceChart");
    if (!container) return;
    container.replaceChildren();
    const recent = records.slice(0, 6);
    if (!recent.length) {
        const empty = document.createElement("p");
        empty.className = "empty-analytics";
        empty.textContent = "Processing metrics will appear here.";
        container.appendChild(empty);
        return;
    }

    const averageSeconds = recent.reduce((sum, r) => sum + numberValue(r.processing_seconds), 0) / recent.length;
    const averageFps = recent.reduce((sum, r) => sum + numberValue(r.processing_fps), 0) / recent.length;
    const averageFrames = recent.reduce((sum, r) => sum + numberValue(r.processed_frames), 0) / recent.length;
    const summary = document.createElement("div");
    summary.className = "performance-summary";
    for (const [label, value] of [
        ["Avg. time", `${averageSeconds.toFixed(1)} s`],
        ["Avg. speed", `${averageFps.toFixed(1)} FPS`],
        ["Avg. frames", Math.round(averageFrames).toLocaleString()]
    ]) {
        const metric = document.createElement("div");
        metric.className = "performance-metric";
        const metricLabel = document.createElement("span");
        metricLabel.textContent = label;
        const metricValue = document.createElement("strong");
        metricValue.textContent = value;
        metric.append(metricLabel, metricValue);
        summary.appendChild(metric);
    }
    container.appendChild(summary);
}

function getHiveNameById(hiveId) {
    if (!hiveId) return "Unassigned";
    const found = userHives.find(h => h.id === hiveId);
    return found ? found.name : "Removed Hive";
}

function renderHistory(records) {
    const tbody = document.getElementById("historyRows");
    const search = (document.getElementById("historySearch").value || "").trim().toLowerCase();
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

        const resultCell = document.createElement("td");
        if (record.result_url) {
            const link = document.createElement("a");
            link.className = "history-download";
            link.href = record.result_url;
            link.download = "";
            link.textContent = "Download";
            resultCell.appendChild(link);
        } else {
            resultCell.textContent = "Unavailable";
        }
        row.appendChild(resultCell);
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

    renderDistribution(records);
    renderActivity(records);
    renderVideoComparison(records);
    renderPerformance(records);
    renderHives();
    renderHistory(records);
}

// =====================================================================
// DYNAMIC REGIONS & LEVEL 2/3 MANAGEMENT DATA LOADERS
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
    if (!activeProfile) return;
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

async function loadManagementData() {
    if (!activeProfile) return;
    const role = (activeProfile.role || "user").toLowerCase();
    if (role !== "manager" && role !== "admin") return;

    const client = window.supabaseClient;
    try {
        await loadRegionsList();

        // RLS automatically scopes these queries:
        // - Managers receive only rows in their assigned region
        // - Admins receive all rows globally
        const [profilesRes, hivesRes, analysesRes] = await Promise.all([
            client.from("profiles").select("id, email, full_name, role, region, created_at").order("created_at", { ascending: false }),
            client.from("hives").select("id, user_id, name, location_note, created_at"),
            client.from("video_analyses").select("id, user_id, hive_id, created_at, video_name, processed_frames, source_frames, processing_seconds, processing_fps, unique_tracks_seen, unique_tracks_by_class, result_url").order("created_at", { ascending: false }).limit(200)
        ]);

        if (profilesRes.error) throw profilesRes.error;
        if (hivesRes.error) throw hivesRes.error;
        if (analysesRes.error) throw analysesRes.error;

        const allProfiles = profilesRes.data || [];
        const allHives = hivesRes.data || [];
        const allAnalyses = analysesRes.data || [];

        renderManagerHub(allProfiles, allHives, allAnalyses);

        if (role === "admin") {
            renderAdminConsole(allProfiles, allHives, allAnalyses);
        }
    } catch (err) {
        console.error("Failed to load management data:", err);
    }
}

function renderManagerHub(profiles, hives, analyses) {
    const beekeepers = profiles.filter(p => p.role === "user");
    const beekeeperIds = new Set(beekeepers.map(b => b.id));
    const regionalHives = hives.filter(h => beekeeperIds.has(h.user_id));
    const regionalAnalyses = analyses.filter(a => beekeeperIds.has(a.user_id));

    let totalNormal = 0;
    let totalPollen = 0;
    for (const a of regionalAnalyses) {
        totalNormal += numberValue(a.unique_tracks_by_class?.["Normal bees"]);
        totalPollen += numberValue(a.unique_tracks_by_class?.["Pollen bees"]);
    }
    const totalBees = totalNormal + totalPollen;
    const pollenPct = totalBees > 0 ? Math.round((totalPollen / totalBees) * 100) : 0;

    document.getElementById("mgrTotalUsers").textContent = beekeepers.length.toLocaleString();
    document.getElementById("mgrTotalHives").textContent = regionalHives.length.toLocaleString();
    document.getElementById("mgrTotalRuns").textContent = regionalAnalyses.length.toLocaleString();
    document.getElementById("mgrPollenRatio").textContent = `${pollenPct}%`;

    const tbody = document.getElementById("managerUsersRows");
    tbody.replaceChildren();

    if (!beekeepers.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 7;
        cell.className = "empty-analytics";
        cell.textContent = "No registered beekeepers found in this region yet.";
        row.appendChild(cell);
        tbody.appendChild(row);
        return;
    }

    for (const user of beekeepers) {
        const uHives = regionalHives.filter(h => h.user_id === user.id);
        const uRuns = regionalAnalyses.filter(a => a.user_id === user.id);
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

        // Promote to Manager button
        const actionCell = document.createElement("td");
        const promoteBtn = document.createElement("button");
        promoteBtn.type = "button";
        promoteBtn.className = "save-role-btn";
        promoteBtn.textContent = "Make Manager";
        promoteBtn.addEventListener("click", async () => {
            if (!confirm(`Promote ${user.full_name || user.email} to Regional Manager for ${user.region}?`)) {
                return;
            }
            const msgEl = document.getElementById("managerActionMessage");
            promoteBtn.disabled = true;
            msgEl.textContent = `Promoting ${user.email} to Manager...`;
            try {
                const { error } = await window.supabaseClient
                    .from("profiles")
                    .update({ role: "manager" })
                    .eq("id", user.id);

                if (error) throw error;
                msgEl.textContent = `${user.email} is now a Regional Manager for ${user.region}.`;
                await loadManagementData();
            } catch (err) {
                console.error("Promotion failed:", err);
                msgEl.textContent = `Could not promote user: ${err.message}`;
                promoteBtn.disabled = false;
            }
        });
        actionCell.appendChild(promoteBtn);
        row.appendChild(actionCell);

        tbody.appendChild(row);
    }
}

function renderAdminConsole(profiles, hives, analyses) {
    const usersCount = profiles.filter(p => p.role === "user").length;
    const managersCount = profiles.filter(p => p.role === "manager").length;
    const adminsCount = profiles.filter(p => p.role === "admin").length;

    document.getElementById("admTotalUsers").textContent = profiles.length.toLocaleString();
    document.getElementById("admRoleBreakdown").textContent = `${usersCount} Users · ${managersCount} Managers · ${adminsCount} Admins`;
    document.getElementById("admTotalHives").textContent = hives.length.toLocaleString();
    document.getElementById("admTotalRuns").textContent = analyses.length.toLocaleString();

    const avgFps = analyses.length
        ? analyses.reduce((s, a) => s + numberValue(a.processing_fps), 0) / analyses.length
        : 0;
    const avgSec = analyses.length
        ? analyses.reduce((s, a) => s + numberValue(a.processing_seconds), 0) / analyses.length
        : 0;

    document.getElementById("admAvgFps").textContent = `${avgFps.toFixed(1)} FPS`;
    document.getElementById("admAvgTime").textContent = `Avg ${avgSec.toFixed(1)}s / video`;

    const usersBody = document.getElementById("adminUsersRows");
    usersBody.replaceChildren();

    // Combine "All Regions" with dynamic regions from Supabase
    const dynamicRegionNames = availableRegions.map(r => r.name);
    const regionsList = ["All Regions", ...new Set(dynamicRegionNames)];
    const rolesList = ["user", "manager", "admin"];

    for (const account of profiles) {
        const row = document.createElement("tr");
        addCell(row, account.full_name || "—");
        addCell(row, account.email);

        // Role dropdown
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

        // Region dropdown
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

        const accHives = hives.filter(h => h.user_id === account.id).length;
        const accRuns = analyses.filter(a => a.user_id === account.id).length;
        addCell(row, accHives.toLocaleString());
        addCell(row, accRuns.toLocaleString());

        // Save button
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

    // Global Detailed Telemetry Logs
    const logsBody = document.getElementById("adminGlobalLogsRows");
    logsBody.replaceChildren();

    if (!analyses.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 9;
        cell.className = "empty-analytics";
        cell.textContent = "No system analyses recorded yet.";
        row.appendChild(cell);
        logsBody.appendChild(row);
        return;
    }

    const profileMap = Object.fromEntries(profiles.map(p => [p.id, p]));
    const hiveMap = Object.fromEntries(hives.map(h => [h.id, h.name]));

    for (const log of analyses) {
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

        const linkCell = document.createElement("td");
        if (log.result_url) {
            const a = document.createElement("a");
            a.className = "history-download";
            a.href = log.result_url;
            a.download = "";
            a.textContent = "Video";
            linkCell.appendChild(a);
        } else {
            linkCell.textContent = "—";
        }
        row.appendChild(linkCell);
        logsBody.appendChild(row);
    }
}

// =====================================================================
// LOAD PERSONAL ANALYTICS (STRICTLY OWNED BY CURRENT USER)
// =====================================================================
async function loadAnalytics() {
    if (!activeProfile) return;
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

document.getElementById("refreshAnalytics")?.addEventListener("click", loadAnalytics);
document.getElementById("refreshManagerBtn")?.addEventListener("click", loadManagementData);
document.getElementById("refreshAdminBtn")?.addEventListener("click", loadManagementData);
document.getElementById("historySearch")?.addEventListener("input", () => renderHistory(myAnalyses));

// =====================================================================
// VIDEO PROCESSING SUBMISSION
// =====================================================================
form.addEventListener("submit", async event => {
    event.preventDefault();
    const file = fileInput.files[0];
    if (!file) {
        message.textContent = "Please select a video.";
        return;
    }

    const selectedHiveId = document.getElementById("selectedHive")?.value || "";

    const formData = new FormData();
    formData.append("video", file);
    formData.append("confidence", confidence.value);
    formData.append("line_percent", linePosition.value);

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

        const videoEl = document.getElementById("resultVideo");
        videoEl.src = data.result_url;
        videoEl.hidden = false;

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
            await loadManagementData();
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
    await loadHives();
    await loadAnalytics();
    await loadManagementData();
});

// Fallback in case profileReady fired before script.js registered listener
if (window.currentUserProfile) {
    applyRoleUI(window.currentUserProfile);
    loadHives().then(() => loadAnalytics()).then(() => loadManagementData());
}

checkModel();