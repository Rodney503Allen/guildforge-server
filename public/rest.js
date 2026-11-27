// public/rest.js

function formatTime(totalSeconds) {
  const seconds = Math.max(0, Number(totalSeconds || 0));
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;

  return `${mins}:${String(secs).padStart(2, "0")}`;
}

window.__restCampfireInterval = window.__restCampfireInterval || null;
window.__restRefreshInterval = window.__restRefreshInterval || null;

function clearRestIntervals() {
  if (window.__restCampfireInterval) {
    clearInterval(window.__restCampfireInterval);
    window.__restCampfireInterval = null;
  }

  if (window.__restRefreshInterval) {
    clearInterval(window.__restRefreshInterval);
    window.__restRefreshInterval = null;
  }
}

function startCampfireTimer() {
  const timer = document.querySelector("[data-campfire-seconds]");
  if (!timer) return;

  if (window.__restCampfireInterval) {
    clearInterval(window.__restCampfireInterval);
  }

  let secondsLeft = Number(timer.dataset.campfireSeconds || 0);
  timer.textContent = formatTime(secondsLeft);

  window.__restCampfireInterval = setInterval(() => {
    secondsLeft--;

    if (secondsLeft <= 0) {
      clearInterval(window.__restCampfireInterval);
      window.__restCampfireInterval = null;

      if (typeof window.openRest === "function") {
        window.openRest();
      }

      return;
    }

    timer.textContent = formatTime(secondsLeft);
  }, 1000);
}

function startRestRefresh() {
  const panel = document.querySelector("[data-rest-active]");
  if (!panel) return;

  if (window.__restRefreshInterval) {
    clearInterval(window.__restRefreshInterval);
  }

  window.__restRefreshInterval = setInterval(async () => {
    try {
      const res = await fetch("/rest/tick", {
        credentials: "include"
      });

      const data = await res.json();
      if (!data?.success) return;

      if (typeof window.loadStatPanel === "function") {
        await window.loadStatPanel();
      }

      if (typeof window.refreshStatPanel === "function") {
        await window.refreshStatPanel();
      }
    } catch (err) {
      console.error("Rest tick failed", err);
    }
  }, 10000);
}

async function startCampfire(event) {
  event?.preventDefault();

  try {
    const res = await fetch("/rest/start-fire", {
      method: "POST",
      credentials: "include"
    });

    const data = await res.json();
    if (!res.ok || !data?.success) { alert(data?.error || "Could not start fire."); return; }

    if (typeof window.openRest === "function") {
      await window.openRest();
    }
    if (typeof window.refreshSharedCampfires === "function") await window.refreshSharedCampfires();
  } catch (err) {
    console.error("Failed to start campfire", err);
  }
}

window.startCampfire = startCampfire;

function initRestModal() {
  clearRestIntervals();
  startCampfireTimer();
  startRestRefresh();
}

async function closeRestModal() {
  clearRestIntervals();

  try {
    await fetch("/rest/stop", {
      method: "POST",
      credentials: "include"
    });
  } catch (err) {
    console.error(err);
  }

  const root = document.getElementById("rest-root");
  if (root) root.innerHTML = "";
}

window.initRestModal = initRestModal;
window.clearRestIntervals = clearRestIntervals;
window.closeRestModal = closeRestModal;

document.addEventListener("DOMContentLoaded", initRestModal);

// Potion use is handled centrally for both /rest and the world rest modal.
// Event delegation survives modal refreshes.
window.__restConsumableBusy = window.__restConsumableBusy || false;

window.useRestConsumable = async function(itemId, slot) {
  if (window.__restConsumableBusy || slot?.disabled) return;
  window.__restConsumableBusy = true;
  if (slot) slot.classList.add("rest-consuming");
  try {
    const response = await fetch("/rest/use-consumable", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId })
    });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.error || "Could not use consumable.");
    if (typeof window.showToast === "function") window.showToast(data.message || "Potion used.");
    if (document.getElementById("restModal") && typeof window.openRest === "function") {
      // Refresh modal without stopping the rest session.
      await window.openRest();
    } else if (document.querySelector(".rest-wrap")) {
      window.location.reload();
    }
    if (typeof window.loadStatPanel === "function") await window.loadStatPanel();
    else if (typeof window.refreshStatPanel === "function") await window.refreshStatPanel();
  } catch (error) {
    const message = error?.message || "Could not use consumable.";
    if (typeof window.showToast === "function") window.showToast(message, "error");
    else alert(message);
  } finally {
    window.__restConsumableBusy = false;
    if (slot) slot.classList.remove("rest-consuming");
  }
};

document.addEventListener("contextmenu", (event) => {
  const slot = event.target.closest?.(".rest-consumable-slot");
  if (!slot) return;
  event.preventDefault();
  if (slot.disabled) return;
  const itemId = Number(slot.dataset.restItemId);
  if (Number.isSafeInteger(itemId) && itemId > 0) window.useRestConsumable(itemId, slot);
});

// Keyboard alternative for accessibility (Enter or Space).
document.addEventListener("click", (event) => {
  const slot = event.target.closest?.(".rest-consumable-slot");
  if (slot && event.detail === 0 && !slot.disabled) {
    const itemId = Number(slot.dataset.restItemId);
    if (Number.isSafeInteger(itemId) && itemId > 0) window.useRestConsumable(itemId, slot);
  }
});

// Render potion tooltips at document level, outside framed/scrollable panels.
// A large z-index on a descendant cannot escape an ancestor stacking context.
let restTooltipPortal = null;
let restTooltipSlot = null;
function hideRestPotionTooltip() {
  if (restTooltipPortal) restTooltipPortal.remove();
  restTooltipPortal = null;
  restTooltipSlot = null;
}
function positionRestPotionTooltip(slot) {
  const original = slot?.querySelector(".rest-consumable-tooltip");
  if (!original || !slot.isConnected) return hideRestPotionTooltip();
  if (restTooltipSlot !== slot || !restTooltipPortal) {
    hideRestPotionTooltip();
    restTooltipPortal = original.cloneNode(true);
    restTooltipPortal.classList.add("rest-tooltip-portal");
    restTooltipPortal.removeAttribute("id");
    document.body.appendChild(restTooltipPortal);
    restTooltipSlot = slot;
  }
  const rect = slot.getBoundingClientRect();
  const tooltip = restTooltipPortal;
  const gap = 8;
  const width = tooltip.offsetWidth || 220;
  const height = tooltip.offsetHeight || 160;
  let x = rect.right + gap;
  if (x + width > window.innerWidth - gap) x = rect.left - width - gap;
  x = Math.max(gap, Math.min(x, window.innerWidth - width - gap));
  const y = Math.max(gap, Math.min(rect.top, window.innerHeight - height - gap));
  tooltip.style.left = `${x}px`;
  tooltip.style.top = `${y}px`;
}
document.addEventListener("pointerover", (event) => {
  const slot = event.target.closest?.(".rest-consumable-slot");
  if (slot) positionRestPotionTooltip(slot);
});
document.addEventListener("pointerout", (event) => {
  const slot = event.target.closest?.(".rest-consumable-slot");
  if (slot && !slot.contains(event.relatedTarget) && restTooltipSlot === slot) hideRestPotionTooltip();
});
document.addEventListener("focusin", (event) => {
  const slot = event.target.closest?.(".rest-consumable-slot");
  if (slot) positionRestPotionTooltip(slot);
});
document.addEventListener("focusout", (event) => {
  const slot = event.target.closest?.(".rest-consumable-slot");
  if (slot && !slot.contains(event.relatedTarget) && restTooltipSlot === slot) hideRestPotionTooltip();
});
window.addEventListener("scroll", () => {
  if (restTooltipSlot) positionRestPotionTooltip(restTooltipSlot);
}, true);
window.addEventListener("resize", () => {
  if (restTooltipSlot) positionRestPotionTooltip(restTooltipSlot);
});



// Survival popup works in the standalone rest page and the injected world modal.
window.toggleSurvivalCraft = function(force) {
  const modal = document.getElementById('survivalCrafting');
  if (!modal) return;
  const shouldOpen = typeof force === 'boolean' ? force : modal.hidden;
  modal.hidden = !shouldOpen;
  if (shouldOpen) modal.querySelector('.survival-modal-panel .rest-btn.ghost')?.focus();
};
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !document.getElementById('survivalCrafting')?.hidden) {
    window.toggleSurvivalCraft(false);
    event.stopPropagation();
  }
});
window.craftSurvival = async function(recipe, button) {
  if (window.__survivalCraftBusy || button?.disabled) return;
  window.__survivalCraftBusy = true;
  const modal = document.getElementById('survivalCrafting');
  const buttons = modal ? Array.from(modal.querySelectorAll('.survival-recipe button')) : [];
  buttons.forEach(b => b.disabled = true);
  const recipeRow = button?.closest('.survival-recipe');
  const progress = recipeRow?.querySelector('.survival-craft-progress');
  const bar = progress?.querySelector('.survival-craft-progress-fill');
  const label = progress?.querySelector('.survival-craft-progress-label');
  if (progress) progress.hidden = false;
  if (bar) { bar.style.transition = 'none'; bar.style.width = '0%'; void bar.offsetWidth; bar.style.transition = 'width 3s linear'; bar.style.width = '100%'; }
  if (label) label.textContent = 'Crafting… 3s';
  const startedAt = performance.now();
  const timer = label ? setInterval(() => {
    const remaining = Math.max(0, (3000 - (performance.now() - startedAt)) / 1000);
    label.textContent = remaining > 0 ? `Crafting… ${remaining.toFixed(1)}s` : 'Finishing…';
  }, 100) : null;
  try {
    const response = await fetch('/rest/craft-survival', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipe })
    });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.error || 'Craft failed.');
    if (timer) clearInterval(timer);
    if (label) label.textContent = 'Complete!';
    if (typeof window.showToast === 'function') window.showToast(data.message || 'Crafted.');
    // Reload the rest content so the ingredient counts and recipe buttons update.
    if (document.getElementById('restModal') && typeof window.openRest === 'function') {
      await window.openRest();
      window.toggleSurvivalCraft(true);
    } else {
      window.location.reload();
    }
  } catch (error) {
    if (typeof window.showToast === 'function') window.showToast(error.message, 'error');
    else alert(error.message || 'Craft failed.');
  } finally {
    if (timer) clearInterval(timer);
    window.__survivalCraftBusy = false;
    if (progress) progress.hidden = true;
    // Restore only originally eligible buttons when the craft fails.
    buttons.forEach(b => { if (b.isConnected && b !== button) b.disabled = false; });
    if (button?.isConnected) button.disabled = false;
  }
};
