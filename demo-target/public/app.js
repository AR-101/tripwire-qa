// Courtside client script: JSON form posts, slot summary, payment, cancellation.
(function () {
  const lkr = (n) => "LKR " + Number(n).toLocaleString("en-US");

  function showError(form, message) {
    const box = form.querySelector(".alert-error");
    if (!box) return alert(message);
    box.textContent = message;
    box.hidden = false;
  }
  async function post(url, data) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
    let body = {};
    try { body = await res.json(); } catch {}
    return { ok: res.ok, status: res.status, body };
  }

  // Generic JSON forms (sign up, log in)
  document.querySelectorAll("form[data-api]").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      const data = Object.fromEntries(new FormData(form));
      const { ok, body } = await post(form.dataset.api, data);
      btn.disabled = false;
      if (ok && body.redirect) location.href = body.redirect;
      else showError(form, body.error || "Something went wrong. Try again.");
    });
  });

  // Slot picker summary
  const slotForm = document.getElementById("slot-form");
  if (slotForm) {
    const update = () => {
      const picked = [...slotForm.querySelectorAll("input[name=h]:checked")];
      const total = picked.reduce((s, i) => s + Number(i.dataset.price), 0);
      document.getElementById("sum-count").textContent = picked.length
        ? `${picked.length} slot${picked.length > 1 ? "s" : ""} selected` : "No slots selected";
      document.getElementById("sum-total").textContent = "Total " + lkr(total);
    };
    slotForm.addEventListener("change", update);
    slotForm.addEventListener("submit", (e) => {
      if (!slotForm.querySelector("input[name=h]:checked")) {
        e.preventDefault();
        alert("Pick at least one slot first.");
      }
    });
    update();
  }

  // Payment
  const payForm = document.getElementById("pay-form");
  if (payForm) {
    const btn = document.getElementById("pay-btn");
    const label = btn.textContent;
    payForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      btn.textContent = "Processing...";
      const { ok, body } = await post("/api/pay", Object.fromEntries(new FormData(payForm)));
      if (ok && body.redirect) return (location.href = body.redirect);
      btn.textContent = label;
      showError(payForm, body.error || "Payment failed. Try again.");
    });
  }

  // Cancel slots
  const cancelForm = document.getElementById("cancel-form");
  if (cancelForm) {
    cancelForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const slotIds = [...cancelForm.querySelectorAll("input[name=slot]:checked")].map((i) => Number(i.value));
      if (!slotIds.length) return showError(cancelForm, "Select at least one slot to cancel.");
      if (!confirm("Cancel the selected slots? You will be refunded for them.")) return;
      const { ok, body } = await post(`/api/bookings/${cancelForm.dataset.booking}/cancel`, { slotIds });
      if (!ok) return showError(cancelForm, body.error || "Could not cancel. Try again.");
      sessionStorage.setItem("courtside-flash", body.message);
      location.reload();
    });
    const flash = sessionStorage.getItem("courtside-flash");
    if (flash) {
      sessionStorage.removeItem("courtside-flash");
      const note = document.createElement("div");
      note.className = "alert-ok";
      note.setAttribute("role", "status");
      note.textContent = flash;
      cancelForm.parentElement.prepend(note);
    }
  }
})();
