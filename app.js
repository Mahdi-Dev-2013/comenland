/* =========================================================
   COMENLAND — APP.JS (PART 1/3: CONFIG, STATE & REALTIME)
   ========================================================= */
const SUPABASE_URL = "https://vrkoqurddqjwgqlzudbe.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_kncQv6kozDP2AYy58RAg_g_DdSNxoHs";

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_AD_DAYS = 24;
const YT_CHANNEL_URL = "https://www.youtube.com/@TanvirAhmedMahdi-13?sub_confirmation=1";

let currentPlayer = null;
let allPlots = [];
let selectedPlotId = null;

// --- UTILITY HELPERS ---
function showToast(msg, type = "info") {
  const container = document.getElementById("toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function openModal(id) {
  document.getElementById(id).classList.remove("hidden");
}

function closeModal(id) {
  document.getElementById(id).classList.add("hidden");
}

function formatHandle(raw, platform) {
  const cleaned = raw.trim().replace(/^@+/, "").replace(/\s+/g, "");
  if (!cleaned) return "";
  const withAt = "@" + cleaned;
  return platform === "instagram" ? withAt.toLowerCase() : withAt;
}

function getSocialUrl(platform, handle) {
  const clean = handle.replace(/^@/, "");
  if (platform === "instagram") {
    return "https://instagram.com/" + clean;
  }
  return "https://youtube.com/@" + clean;
}


function formatTimeLeft(expiresAt) {
  if (!expiresAt) return "";
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return "Expired";
  const totalHours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return days > 0 ? `${days}d ${hours}h left` : `${hours}h left`;
}

async function logWorldActivity(message) {
  await sb.from("activity_feed").insert({ message });
}

// --- HUD & PLAYER STATE ---
function updateHud() {
  if (!currentPlayer) return;
  document.getElementById("hudPlayerBadge").textContent = currentPlayer.display_name;
  document.getElementById("hudBalance").textContent = currentPlayer.is_admin
    ? "∞"
    : currentPlayer.cbx.toLocaleString();

  document
    .getElementById("hudStarterSlot")
    .classList.toggle("hidden", !currentPlayer.free_starter_slot);
  document
    .getElementById("hudMiddleSlot")
    .classList.toggle("hidden", !currentPlayer.free_middle_slot);
  document
    .getElementById("btnOpenAdmin")
    .classList.toggle("hidden", !currentPlayer.is_admin);
}

async function refreshPlayer() {
  if (!currentPlayer) return;
  const { data } = await sb
    .from("players")
    .select("*")
    .eq("id", currentPlayer.id)
    .single();
  if (data) {
    currentPlayer = data;
    updateHud();
    enforceAccessStatus();
  }
}

function enforceAccessStatus() {
  if (!currentPlayer) return;
  if (currentPlayer.is_banned) {
    document.body.innerHTML =
      '<div style="color:#f87171;padding:40px;text-align:center;font-family:sans-serif;"><h1>🚫 You have been permanently banned from Comenland.</h1></div>';
  } else if (
    currentPlayer.kicked_until &&
    new Date(currentPlayer.kicked_until).getTime() > Date.now()
  ) {
    const until = new Date(currentPlayer.kicked_until).toLocaleString();
    document.body.innerHTML = `<div style="color:#fbbf24;padding:40px;text-align:center;font-family:sans-serif;"><h1>⏳ Temporary Kick (24h Timeout)</h1><p>Come back after: ${until}</p></div>`;
  }
}

// --- LOAD & RENDER 12x12 GRID ---
async function loadPlots() {
  const { data, error } = await sb
    .from("plots")
    .select("*")
    .order("id", { ascending: true });
  if (error) {
    showToast("Error loading map: " + error.message, "error");
    return;
  }
  allPlots = data || [];
  await clearExpiredPlotsClientCheck();
  renderGrid();
}

async function clearExpiredPlotsClientCheck() {
  const now = Date.now();
  const expired = allPlots.filter(
    (p) => p.owner_id && p.expires_at && new Date(p.expires_at).getTime() <= now
  );
  for (const plot of expired) {
    await sb
      .from("plots")
      .update({
        owner_id: null,
        owner_display: null,
        platform: null,
        handle: null,
        expires_at: null,
        for_sale: false,
        sale_price: null,
      })
      .eq("id", plot.id);
  }
}

function renderGrid() {
  const grid = document.getElementById("landGrid");
  grid.innerHTML = "";

  allPlots.forEach((plot) => {
    const tile = document.createElement("div");
    const zoneClass = `zone-${plot.zone.toLowerCase().split(" ")[0]}`;
    tile.className = `plot-tile ${zoneClass} ${plot.owner_id ? "claimed" : ""} ${
      plot.for_sale ? "for-sale" : ""
    }`;

    const isClaimed = Boolean(plot.owner_id && plot.handle);
    const platIcon = plot.platform === "instagram" ? "📸" : "▶";
    const metaText = plot.for_sale
      ? `SALE: ${plot.sale_price} CBX`
      : isClaimed
      ? formatTimeLeft(plot.expires_at)
      : `${plot.base_price} CBX`;

    tile.innerHTML = `
      <div class="tile-top">
        <span>#${plot.id + 1}</span>
        <span>${isClaimed ? platIcon : plot.zone[0]}</span>
      </div>
      <div class="tile-handle ${isClaimed ? "" : "empty-label"}">
        ${isClaimed ? plot.handle : "OPEN"}
      </div>
      <div class="tile-meta ${plot.for_sale ? "sale-tag" : ""}">
        ${metaText}
      </div>
    `;

    tile.addEventListener("click", () => handlePlotClick(plot));
    grid.appendChild(tile);
  });
}

// --- REALTIME SUBSCRIPTIONS ---
function initRealtime() {
  sb.channel("comenland-live")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "plots" },
      (payload) => {
        if (payload.new) {
          const idx = allPlots.findIndex((p) => p.id === payload.new.id);
          if (idx !== -1) allPlots[idx] = payload.new;
          renderGrid();
        }
      }
    )
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "players" },
      (payload) => {
        if (currentPlayer && payload.new && payload.new.id === currentPlayer.id) {
          currentPlayer = payload.new;
          updateHud();
          enforceAccessStatus();
        }
      }
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "activity_feed" },
      (payload) => {
        if (payload.new) {
          document.getElementById("liveTicker").textContent =
            "📢 " + payload.new.message;
        }
      }
    )
    .subscribe();
}
/* =========================================================
   COMENLAND — APP.JS (PART 2/3: ONBOARDING, ADS & MARKET)
   ========================================================= */

// --- 1. ONBOARDING ("Let Us Know About U") ---
async function initSession() {
  const savedUsername = localStorage.getItem("comenland_username");
  if (savedUsername) {
    const { data } = await sb
      .from("players")
      .select("*")
      .eq("username", savedUsername)
      .single();
    if (data) {
      currentPlayer = data;
      closeModal("onboardingModal");
      updateHud();
      enforceAccessStatus();
      return;
    }
  }
  openModal("onboardingModal");
}

document.getElementById("onboardingForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const rawName = document.getElementById("inputPlayerName").value.trim();
  if (!rawName) return;

  const isSub =
    document.querySelector('input[name="isSubscribed"]:checked')?.value === "yes";
  const seesVideos =
    document.querySelector('input[name="seesVideos"]:checked')?.value === "yes";

  const cleanUsername = rawName.toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!cleanUsername) {
    showToast("Please enter letters or numbers for your name.", "error");
    return;
  }

  // Check if player already exists (including creator "mahdi")
  let { data: existing } = await sb
    .from("players")
    .select("*")
    .eq("username", cleanUsername)
    .single();

  if (existing) {
    if (existing.is_admin) {
      const pin = prompt("👑 Enter Mahdi Creator PIN:");
      if (!pin) return;
      const { data: ok } = await sb.rpc("verify_mahdi_admin", { pin_input: pin });
      if (!ok) {
        showToast("Wrong Admin PIN!", "error");
        return;
      }
    }
    currentPlayer = existing;
  } else {
    const displayName = `~${rawName.replace(/^~+/, "")}`;
    const starterCbx = seesVideos ? 250 : 0;
    const { data: created, error } = await sb
      .from("players")
      .insert({
        username: cleanUsername,
        display_name: displayName,
        cbx: starterCbx,
        free_starter_slot: isSub,
      })
      .select()
      .single();

    if (error) {
      showToast("Could not create profile: " + error.message, "error");
      return;
    }
    currentPlayer = created;
    await logWorldActivity(`${currentPlayer.display_name} entered Comenland!`);
  }

  localStorage.setItem("comenland_username", currentPlayer.username);
  closeModal("onboardingModal");
  updateHud();
  enforceAccessStatus();

  // Immediately open Create Ad popup on entry as specified
  selectedPlotId = null;
  openCreateAdModal(null);
});

// --- 2. CREATE / CLAIM AD FLOW ---
function openCreateAdModal(plot) {
  selectedPlotId = plot ? plot.id : null;
  const summaryEl = document.getElementById("adPlotSummary");

  if (plot) {
    const usesStarter =
      currentPlayer.free_starter_slot &&
      (plot.zone === "Corner" || plot.zone === "Outer Ring");
    const usesMiddle =
      currentPlayer.free_middle_slot && plot.zone === "Middle Ring";
    const costLabel = currentPlayer.is_admin
      ? "FREE (👑 Admin)"
      : usesStarter
      ? "FREE (1 Starter Slot)"
      : usesMiddle
      ? "FREE (1 Middle-Ring Slot)"
      : `${plot.base_price} CBX`;

    summaryEl.textContent = `Claiming Plot #${plot.id + 1} (${plot.zone}) — Cost: ${costLabel}`;
  } else {
    summaryEl.textContent = currentPlayer.free_starter_slot
      ? "Using your 1 Free Starter Slot on an open Corner/Outer plot!"
      : "Pick any open plot on the map after entering your handle, or claim automatically.";
  }

  document.getElementById("inputAdHandle").value = "";
  updateHandlePreview();
  openModal("createAdModal");
}

function updateHandlePreview() {
  const platform =
    document.querySelector('input[name="adPlatform"]:checked')?.value || "youtube";
  const raw = document.getElementById("inputAdHandle").value || "@YourHandle";
  const formatted = formatHandle(raw, platform) || "@YourHandle";
  const url =
    platform === "instagram" ? "https://instagram.com" : "https://youtube.com";
  document.getElementById(
    "handlePreview"
  ).textContent = `Preview: ${formatted} → ${url}`;
}

document.getElementById("inputAdHandle").addEventListener("input", updateHandlePreview);
document.querySelectorAll('input[name="adPlatform"]').forEach((r) =>
  r.addEventListener("change", updateHandlePreview)
);

document.getElementById("createAdForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentPlayer) return;

  const platform = document.querySelector('input[name="adPlatform"]:checked').value;
  const formattedHandle = formatHandle(
    document.getElementById("inputAdHandle").value,
    platform
  );
  if (!formattedHandle) {
    showToast("Please enter a valid @handle.", "error");
    return;
  }

  // Find target plot (either clicked plot or auto-pick open plot)
  let targetPlot =
    selectedPlotId !== null
      ? allPlots.find((p) => p.id === selectedPlotId)
      : allPlots.find(
          (p) =>
            !p.owner_id &&
            (p.zone === "Corner" || p.zone === "Outer Ring")
        ) || allPlots.find((p) => !p.owner_id);

  if (!targetPlot) {
    showToast("No open plots available right now! Check the Market.", "error");
    return;
  }

  if (targetPlot.owner_id && !currentPlayer.is_admin) {
    showToast("That plot was just claimed by someone else!", "error");
    return;
  }

  // Determine payment / free slot usage
  let useStarter = false;
  let useMiddle = false;
  let cbxCost = targetPlot.base_price;

  if (currentPlayer.is_admin) {
    cbxCost = 0;
  } else if (
    currentPlayer.free_starter_slot &&
    (targetPlot.zone === "Corner" || targetPlot.zone === "Outer Ring")
  ) {
    useStarter = true;
    cbxCost = 0;
  } else if (
    currentPlayer.free_middle_slot &&
    targetPlot.zone === "Middle Ring"
  ) {
    useMiddle = true;
    cbxCost = 0;
  }

  if (!currentPlayer.is_admin && currentPlayer.cbx < cbxCost) {
    showToast(
      `Not enough CBX! You need ${cbxCost} CBX for ${targetPlot.zone}.`,
      "error"
    );
    return;
  }

  const expiresAt = new Date(Date.now() + DEFAULT_AD_DAYS * DAY_MS).toISOString();

  const { error: plotErr } = await sb
    .from("plots")
    .update({
      owner_id: currentPlayer.id,
      owner_display: currentPlayer.display_name,
      platform,
      handle: formattedHandle,
      expires_at: expiresAt,
      for_sale: false,
      sale_price: null,
    })
    .eq("id", targetPlot.id);

  if (plotErr) {
    showToast("Failed to publish ad: " + plotErr.message, "error");
    return;
  }

  // Deduct CBX or consume free slot
  if (!currentPlayer.is_admin) {
    const newCbx = currentPlayer.cbx - cbxCost;
    await sb
      .from("players")
      .update({
        cbx: newCbx,
        free_starter_slot: useStarter ? false : currentPlayer.free_starter_slot,
        free_middle_slot: useMiddle ? false : currentPlayer.free_middle_slot,
      })
      .eq("id", currentPlayer.id);
    await refreshPlayer();
  }

  closeModal("createAdModal");
  showToast(`Published ${formattedHandle} on Plot #${targetPlot.id + 1}!`, "success");
  await logWorldActivity(
    `${currentPlayer.display_name} claimed Plot #${targetPlot.id + 1} (${formattedHandle})`
  );
});

// --- 3. PLOT INSPECTOR & RESALE LISTING ---
function handlePlotClick(plot) {
  if (!currentPlayer) {
    openModal("onboardingModal");
    return;
  }

  if (!plot.owner_id) {
    openCreateAdModal(plot);
    return;
  }

  const isOwner = plot.owner_id === currentPlayer.id;
  const socialUrl = getSocialUrl(plot.platform, plot.handle);
  const timeLeft = formatTimeLeft(plot.expires_at);

  document.getElementById(
    "infoPlotTitle"
  ).textContent = `Plot #${plot.id + 1} — ${plot.zone}`;

  let html = `
    <p><strong>Advertiser:</strong> ${plot.handle} (${plot.platform.toUpperCase()})</p>
    <p><strong>Owner:</strong> ${plot.owner_display}</p>
    <p><strong>Time Remaining:</strong> ${timeLeft}</p>
    <a href="${socialUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-full" style="text-align:center;text-decoration:none;">
      Visit ${plot.handle} on ${plot.platform === "instagram" ? "Instagram" : "YouTube"} ↗
    </a>
  `;

  if (plot.for_sale && !isOwner) {
    html += `
      <div class="toggle-group" style="margin-top:8px;">
        <span>🏷️ <strong>For Sale: ${plot.sale_price} CBX</strong> (Resets timer to fresh 24h!)</span>
        <button class="btn btn-market btn-full" onclick="buyResalePlot(${plot.id})">
          Buy Plot for ${plot.sale_price} CBX
        </button>
      </div>
    `;
  }

  if (isOwner) {
    html += `
      <div class="toggle-group" style="margin-top:8px;">
        <span>List this plot on Creator Marketplace (1–1,000 CBX):</span>
        <div class="btn-row">
          <input type="number" id="listPriceInput" min="1" max="1000" placeholder="Price (1-1000)" value="${
            plot.sale_price || 150
          }" />
          <button class="btn btn-market" onclick="listPlotForSale(${plot.id})">
            ${plot.for_sale ? "Update Price" : "List for Sale"}
          </button>
        </div>
        ${
          plot.for_sale
            ? `<button class="btn btn-ghost" onclick="unlistPlot(${plot.id})">Remove Listing</button>`
            : ""
        }
      </div>
    `;
  }

  if (currentPlayer.is_admin) {
    html += `
      <div class="toggle-group" style="margin-top:8px;border-color:#fbbf24;">
        <span style="color:#fbbf24;font-weight:700;">👑 Admin Override</span>
        <div class="btn-row">
          <button class="btn btn-warn" onclick="adminResetPlot(${plot.id})">Reset to Empty</button>
          <button class="btn btn-primary" onclick="closeModal('plotInfoModal');openCreateAdModal(allPlots.find(p=>p.id===${plot.id}))">Conquer Plot</button>
        </div>
      </div>
    `;
  }

  document.getElementById("plotInfoBody").innerHTML = html;
  openModal("plotInfoModal");
}

async function listPlotForSale(plotId) {
  const price = parseInt(document.getElementById("listPriceInput").value, 10);
  if (isNaN(price) || price < 1 || price > 1000) {
    showToast("Price must be between 1 and 1,000 CBX.", "error");
    return;
  }
  await sb
    .from("plots")
    .update({ for_sale: true, sale_price: price })
    .eq("id", plotId);
  closeModal("plotInfoModal");
  showToast(`Plot #${plotId + 1} listed for ${price} CBX!`, "success");
  await logWorldActivity(
    `${currentPlayer.display_name} listed Plot #${plotId + 1} for ${price} CBX`
  );
}

async function unlistPlot(plotId) {
  await sb
    .from("plots")
    .update({ for_sale: false, sale_price: null })
    .eq("id", plotId);
  closeModal("plotInfoModal");
  showToast("Listing removed.", "info");
}

// --- 4. CREATOR MARKETPLACE (Alt + M) & 24H RESALE RESET ---
function renderMarketplace() {
  const listEl = document.getElementById("marketList");
  const forSalePlots = allPlots.filter((p) => p.for_sale && p.owner_id);

  if (forSalePlots.length === 0) {
    listEl.innerHTML =
      '<p class="muted">No plots are currently listed for sale. Click any plot you own to list it!</p>';
    return;
  }

  listEl.innerHTML = forSalePlots
    .map(
      (p) => `
      <div class="market-card">
        <strong>Plot #${p.id + 1} (${p.zone})</strong>
        <span class="muted">Current: ${p.handle} (${p.owner_display})</span>
        <span style="color:#2dd4bf;font-weight:700;">Price: ${p.sale_price} CBX</span>
        <small class="muted">Buying resets timer to 24h</small>
        <button class="btn btn-market" onclick="buyResalePlot(${p.id})">
          Buy Now (${p.sale_price} CBX)
        </button>
      </div>
    `
    )
    .join("");
}

async function buyResalePlot(plotId) {
  const plot = allPlots.find((p) => p.id === plotId);
  if (!plot || !plot.for_sale) return;

  if (plot.owner_id === currentPlayer.id) {
    showToast("You already own this plot!", "error");
    return;
  }

  if (!currentPlayer.is_admin && currentPlayer.cbx < plot.sale_price) {
    showToast(`You need ${plot.sale_price} CBX to buy this plot.`, "error");
    return;
  }

  const buyerHandle = prompt(
    `Enter your ${plot.platform.toUpperCase()} @handle for Plot #${plot.id + 1}:`
  );
  if (!buyerHandle) return;
  const formattedHandle = formatHandle(buyerHandle, plot.platform);

  // Pay seller & deduct buyer
  if (!currentPlayer.is_admin) {
    await sb
      .from("players")
      .update({ cbx: currentPlayer.cbx - plot.sale_price })
      .eq("id", currentPlayer.id);
  }

  const { data: seller } = await sb
    .from("players")
    .select("cbx")
    .eq("id", plot.owner_id)
    .single();
  if (seller) {
    await sb
      .from("players")
      .update({ cbx: seller.cbx + plot.sale_price })
      .eq("id", plot.owner_id);
  }

  // 24-Hour Resale Reset Rule: fresh 24h timer on purchase
  const fresh24h = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  await sb
    .from("plots")
    .update({
      owner_id: currentPlayer.id,
      owner_display: currentPlayer.display_name,
      handle: formattedHandle,
      expires_at: fresh24h,
      for_sale: false,
      sale_price: null,
    })
    .eq("id", plot.id);

  await refreshPlayer();
  closeModal("plotInfoModal");
  closeModal("marketModal");
  showToast(
    `Bought Plot #${plot.id + 1} for ${plot.sale_price} CBX! Fresh 24h timer active.`,
    "success"
  );
  await logWorldActivity(
    `${currentPlayer.display_name} bought Plot #${plot.id + 1} on the Market for ${plot.sale_price} CBX!`
  );
}
/* =========================================================
   COMENLAND — APP.JS (PART 3/3: REWARDS, ADMIN & BOOT)
   ========================================================= */

// --- 5. FREE REWARD BUTTON (+500 CBX + 1 MIDDLE-RING SLOT) ---
document.getElementById("btnFreeReward").addEventListener("click", async () => {
  window.open(YT_CHANNEL_URL, "_blank", "noopener,noreferrer");

  if (!currentPlayer) return;
  if (currentPlayer.claimed_yt_reward) {
    showToast("You already claimed your one-time YouTube reward!", "info");
    return;
  }

  const { error } = await sb
    .from("players")
    .update({
      cbx: currentPlayer.cbx + 500,
      free_middle_slot: true,
      claimed_yt_reward: true,
    })
    .eq("id", currentPlayer.id);

  if (!error) {
    await refreshPlayer();
    showToast("🎉 Claimed +500 CBX & 1 Free Middle-Ring Slot!", "success");
    await logWorldActivity(
      `${currentPlayer.display_name} claimed the YouTube +500 CBX reward!`
    );
  }
});

// --- 6. REDEEM TOP-10 PINNED COMMENT CODE ---
document.getElementById("btnOpenPromo").addEventListener("click", () => {
  openModal("promoModal");
});

document.getElementById("promoForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentPlayer) return;

  const code = document.getElementById("inputPromoCode").value.trim().toUpperCase();
  if (!code) return;

  const { data: promo } = await sb
    .from("promo_codes")
    .select("*")
    .eq("code", code)
    .single();

  if (!promo) {
    showToast("Invalid promo code.", "error");
    return;
  }
  if (promo.redeemed_by) {
    showToast("This Top-10 code has already been redeemed!", "error");
    return;
  }

  await sb
    .from("promo_codes")
    .update({
      redeemed_by: currentPlayer.id,
      redeemed_at: new Date().toISOString(),
    })
    .eq("code", code);

  await sb
    .from("players")
    .update({ cbx: currentPlayer.cbx + promo.reward_cbx })
    .eq("id", currentPlayer.id);

  await refreshPlayer();
  document.getElementById("inputPromoCode").value = "";
  closeModal("promoModal");
  showToast(`🎟️ Code redeemed! +${promo.reward_cbx} CBX added!`, "success");
  await logWorldActivity(
    `${currentPlayer.display_name} redeemed a Top-10 Comment Code (+${promo.reward_cbx} CBX)!`
  );
});

// --- 7. MAHDI ADMIN CONTROLS ---
let adminPinVerified = false;
document.getElementById("btnOpenAdmin").addEventListener("click", async () => {
  if (!currentPlayer?.is_admin) return;
  if (!adminPinVerified) {
    const pin = prompt("👑 Verify Mahdi Admin PIN:");
    if (!pin) return;
    const { data: ok } = await sb.rpc("verify_mahdi_admin", { pin_input: pin });
    if (!ok) {
      showToast("Wrong Admin PIN!", "error");
      return;
    }
    adminPinVerified = true;
  }
  openModal("adminModal");
});

document.getElementById("btnGenCode").addEventListener("click", async () => {
  if (!currentPlayer?.is_admin) return;
  const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
  const code = `MAHDI-TOP10-${suffix}`;

  const { error } = await sb
    .from("promo_codes")
    .insert({ code, reward_cbx: 250 });

  if (!error) {
    document.getElementById("generatedCodeBox").textContent = code;
    showToast(`Generated ${code} (+250 CBX)`, "success");
  }
});

document.getElementById("adminGiftForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentPlayer?.is_admin) return;

  const targetRaw = document
    .getElementById("giftTargetUser")
    .value.trim()
    .toLowerCase()
    .replace(/^~/, "");
  const amount = parseInt(document.getElementById("giftAmount").value, 10);
  if (!targetRaw || isNaN(amount) || amount < 1) return;

  const { data: target } = await sb
    .from("players")
    .select("*")
    .eq("username", targetRaw)
    .single();

  if (!target) {
    showToast("Player not found.", "error");
    return;
  }

  await sb
    .from("players")
    .update({ cbx: target.cbx + amount })
    .eq("id", target.id);

  showToast(`Gifted ${amount} CBX to ${target.display_name}!`, "success");
  await logWorldActivity(
    `👑 Mahdi gifted +${amount} CBX to ${target.display_name}!`
  );
  e.target.reset();
});

document.getElementById("btnKickUser").addEventListener("click", async () => {
  if (!currentPlayer?.is_admin) return;
  const targetRaw = document
    .getElementById("modTargetUser")
    .value.trim()
    .toLowerCase()
    .replace(/^~/, "");
  if (!targetRaw) return;

  const kickUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { data: target } = await sb
    .from("players")
    .update({ kicked_until: kickUntil })
    .eq("username", targetRaw)
    .select()
    .single();

  if (target) {
    showToast(`Kicked ${target.display_name} for 24h.`, "info");
    await logWorldActivity(`⚠️ 👑 Mahdi kicked ${target.display_name} for 24h.`);
  }
});

document.getElementById("btnBanUser").addEventListener("click", async () => {
  if (!currentPlayer?.is_admin) return;
  const targetRaw = document
    .getElementById("modTargetUser")
    .value.trim()
    .toLowerCase()
    .replace(/^~/, "");
  if (!targetRaw) return;

  const { data: target } = await sb
    .from("players")
    .update({ is_banned: true })
    .eq("username", targetRaw)
    .select()
    .single();

  if (target) {
    // Wipe active ads back to empty plots
    await sb
      .from("plots")
      .update({
        owner_id: null,
        owner_display: null,
        platform: null,
        handle: null,
        expires_at: null,
        for_sale: false,
        sale_price: null,
      })
      .eq("owner_id", target.id);

    showToast(`Permanently banned ${target.display_name} & wiped plots.`, "error");
    await logWorldActivity(
      `🚫 👑 Mahdi permanently banned ${target.display_name} and cleared their plots.`
    );
  }
});

async function adminResetPlot(plotId) {
  if (!currentPlayer?.is_admin) return;
  await sb
    .from("plots")
    .update({
      owner_id: null,
      owner_display: null,
      platform: null,
      handle: null,
      expires_at: null,
      for_sale: false,
      sale_price: null,
    })
    .eq("id", plotId);
  closeModal("plotInfoModal");
  showToast(`Plot #${plotId + 1} reset to empty.`, "info");
}

// --- 8. GLOBAL SHORTCUTS & MODAL CLOSE WIRING ---
document.getElementById("btnOpenMarket").addEventListener("click", () => {
  renderMarketplace();
  openModal("marketModal");
});

window.addEventListener("keydown", (e) => {
  if (e.altKey && e.key.toLowerCase() === "m") {
    e.preventDefault();
    const modal = document.getElementById("marketModal");
    if (modal.classList.contains("hidden")) {
      renderMarketplace();
      openModal("marketModal");
    } else {
      closeModal("marketModal");
    }
  }
});

document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close")));
});

// --- BOOT APPLICATION ---
(async function boot() {
  await loadPlots();
  initRealtime();
  await initSession();
  setInterval(renderGrid, 60000);
})();
