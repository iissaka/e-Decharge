const API_BASE_URL = "";

function isSignatureEmpty(canvas) {
  const context = canvas.getContext("2d");
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] !== 0) {
      return false;
    }
  }
  return true;
}

function clearSignature(canvas) {
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
}

function setupSignaturePad(canvas) {
  const context = canvas.getContext("2d");
  context.strokeStyle = "#7d3f37";
  context.lineWidth = 2;
  context.lineCap = "round";

  let isDrawing = false;

  const getPosition = (event) => {
    const rect = canvas.getBoundingClientRect();
    if (event.touches && event.touches.length > 0) {
      return {
        x: event.touches[0].clientX - rect.left,
        y: event.touches[0].clientY - rect.top
      };
    }
    return { x: event.offsetX, y: event.offsetY };
  };

  const startDrawing = (event) => {
    isDrawing = true;
    const { x, y } = getPosition(event);
    context.beginPath();
    context.moveTo(x, y);
  };

  const draw = (event) => {
    if (!isDrawing) {
      return;
    }
    if (event.cancelable) {
      event.preventDefault();
    }
    const { x, y } = getPosition(event);
    context.lineTo(x, y);
    context.stroke();
  };

  const endDrawing = () => {
    if (!isDrawing) {
      return;
    }
    isDrawing = false;
    context.closePath();
  };

  canvas.addEventListener("mousedown", startDrawing);
  canvas.addEventListener("mousemove", draw);
  canvas.addEventListener("mouseup", endDrawing);
  canvas.addEventListener("mouseleave", endDrawing);
  canvas.addEventListener("touchstart", startDrawing, { passive: false });
  canvas.addEventListener("touchmove", draw, { passive: false });
  canvas.addEventListener("touchend", endDrawing);
}

function getStatusClass(status) {
  if (status === "signed") {
    return "badge badge-signed";
  }
  if (status === "declined") {
    return "badge badge-declined";
  }
  return "badge badge-pending";
}

function setButtonsState(buttons, disabled) {
  buttons.forEach((button) => {
    button.disabled = disabled;
  });
}

function getDocumentLabel(doc) {
  return doc.original_name || doc.filename;
}

function getDechargeDetail(doc) {
  const detail = (doc.detail_text || "").trim();
  return detail || "Aucun détail fourni.";
}

function getDetailLines(doc) {
  const detail = (doc.detail_text || "").trim();
  if (!detail) {
    return [];
  }
  return detail.split("\n").map((line) => line.trim()).filter(Boolean);
}

function getAdminStatusLabel(status) {
  if (status === "signed") {
    return "Signé";
  }
  if (status === "declined") {
    return "Refusé";
  }
  return "En attente";
}

function getHistoryLabel(doc) {
  const when = doc.timestamp ? new Date(doc.timestamp).toLocaleString("fr-FR") : "-";
  if (doc.status === "declined" && doc.motif) {
    return `Refusé le ${when} (${doc.motif})`;
  }
  if (doc.status === "signed") {
    return `Signé le ${when}`;
  }
  return "En attente";
}

function normalizeText(value) {
  return (value || "").toString().trim().toLowerCase();
}

function downloadDocument(filename) {
  const link = document.createElement("a");
  link.href = `${API_BASE_URL}/download/${filename}`;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

async function signDocument(doc, refs, refresh, buttons) {
  setButtonsState(buttons, true);

  const name = refs.nameInput.value.trim();

  if (!name) {
    alert("Indiquez votre nom");
    setButtonsState(buttons, false);
    return;
  }
  if (isSignatureEmpty(refs.signatureCanvas)) {
    alert("Ajoutez votre signature électronique");
    setButtonsState(buttons, false);
    return;
  }

  const signatureDataUrl = refs.signatureCanvas.toDataURL("image/png");

  const response = await fetch(`${API_BASE_URL}/sign`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: doc.filename,
      userName: name,
      recipientName: doc.reserved_for || name,
      deliveredProduct: getDocumentLabel(doc),
      signatureDataUrl
    })
  });

  if (!response.ok) {
    alert("Erreur lors de la signature");
    setButtonsState(buttons, false);
    return;
  }

  downloadDocument(doc.filename);
  clearSignature(refs.signatureCanvas);
  await refresh();
  setButtonsState(buttons, false);
}

async function declineDocument(doc, refs, motifInput, refresh, buttons) {
  setButtonsState(buttons, true);

  const motif = motifInput.value.trim();
  const recipientName = doc.reserved_for || refs.nameInput.value.trim();
  if (!motif) {
    alert("Indiquez un motif de refus");
    setButtonsState(buttons, false);
    return;
  }
  if (!recipientName) {
    alert("Indiquez votre nom");
    setButtonsState(buttons, false);
    return;
  }

  const response = await fetch(`${API_BASE_URL}/decline`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: doc.filename, motif, recipientName })
  });

  if (!response.ok) {
    alert("Erreur lors du refus");
    setButtonsState(buttons, false);
    return;
  }

  motifInput.value = "";
  await refresh();
  setButtonsState(buttons, false);
}

function renderAdminStats(docs, statsRoot) {
  if (!statsRoot) {
    return;
  }

  const pendingCount = docs.filter((doc) => doc.status === "pending").length;
  const signedCount = docs.filter((doc) => doc.status === "signed").length;
  const declinedCount = docs.filter((doc) => doc.status === "declined").length;

  statsRoot.innerHTML = `
    <article class="admin-stat-card admin-stat-total">
      <span class="admin-stat-label">📊 Total</span>
      <strong class="admin-stat-value">${docs.length}</strong>
    </article>
    <article class="admin-stat-card admin-stat-pending">
      <span class="admin-stat-label">🕒 En attente</span>
      <strong class="admin-stat-value">${pendingCount}</strong>
    </article>
    <article class="admin-stat-card admin-stat-signed">
      <span class="admin-stat-label">✅ Signé</span>
      <strong class="admin-stat-value">${signedCount}</strong>
    </article>
    <article class="admin-stat-card admin-stat-declined">
      <span class="admin-stat-label">❌ Refusé</span>
      <strong class="admin-stat-value">${declinedCount}</strong>
    </article>
  `;
}

function renderAdminTable(docs, tableBody, searchQuery) {
  tableBody.innerHTML = "";

  const normalizedQuery = normalizeText(searchQuery);
  const filteredDocs = normalizedQuery
    ? docs.filter((doc) => {
      const user = normalizeText(doc.reserved_for || doc.recipient_name);
      const documentName = normalizeText(getDocumentLabel(doc));
      const status = normalizeText(getAdminStatusLabel(doc.status));
      const history = normalizeText(getHistoryLabel(doc));
      return user.includes(normalizedQuery)
        || documentName.includes(normalizedQuery)
        || status.includes(normalizedQuery)
        || history.includes(normalizedQuery);
    })
    : docs;

  if (!filteredDocs.length) {
    const emptyRow = document.createElement("tr");
    const emptyCell = document.createElement("td");
    emptyCell.colSpan = 5;
    emptyCell.className = "table-empty";
    emptyCell.textContent = normalizedQuery ? "Aucun résultat" : "Aucun document";
    emptyRow.appendChild(emptyCell);
    tableBody.appendChild(emptyRow);
    return;
  }

  filteredDocs.forEach((doc) => {
    const row = document.createElement("tr");

    const userCell = document.createElement("td");
    userCell.textContent = doc.reserved_for || doc.recipient_name || "-";

    const documentCell = document.createElement("td");
    documentCell.className = "table-doc-name";
    documentCell.textContent = getDocumentLabel(doc);

    const statusCell = document.createElement("td");
    const statusBadge = document.createElement("span");
    statusBadge.className = getStatusClass(doc.status);
    statusBadge.textContent = getAdminStatusLabel(doc.status);
    statusCell.appendChild(statusBadge);

    const historyCell = document.createElement("td");
    historyCell.textContent = getHistoryLabel(doc);

    const retrieveCell = document.createElement("td");
    if (doc.status === "signed") {
      const retrieveLink = document.createElement("a");
      retrieveLink.className = "btn btn-link btn-sm";
      retrieveLink.href = `${API_BASE_URL}/download/${doc.filename}`;
      retrieveLink.target = "_blank";
      retrieveLink.rel = "noreferrer";
      retrieveLink.textContent = "Récupérer";
      retrieveCell.appendChild(retrieveLink);
    } else {
      retrieveCell.textContent = "-";
    }

    row.appendChild(userCell);
    row.appendChild(documentCell);
    row.appendChild(statusCell);
    row.appendChild(historyCell);
    row.appendChild(retrieveCell);
    tableBody.appendChild(row);
  });
}

function buildUserDocItem(doc, userName, refresh) {
  const li = document.createElement("li");
  li.className = "doc-item user-doc-item";

  const title = document.createElement("h3");
  title.className = "user-doc-title";
  title.textContent = `Document : ${getDocumentLabel(doc)}`;

  const detailLabel = document.createElement("div");
  detailLabel.className = "user-field-label";
  detailLabel.textContent = "Détail de la décharge :";

  const detailText = document.createElement("p");
  detailText.className = "user-detail-text";
  const detailLines = getDetailLines(doc);
  if (!detailLines.length) {
    detailText.textContent = "Aucun détail fourni.";
  } else {
    const detailsList = document.createElement("ul");
    detailsList.className = "detail-lines-list";
    detailLines.forEach((line) => {
      const item = document.createElement("li");
      item.textContent = line;
      detailsList.appendChild(item);
    });
    detailText.appendChild(detailsList);
  }

  const nameRow = document.createElement("div");
  nameRow.className = "user-field-row";

  const nameLabel = document.createElement("label");
  nameLabel.className = "user-field-label";
  nameLabel.textContent = "Nom :";

  const nameInput = document.createElement("input");
  nameInput.className = "input";
  nameInput.type = "text";
  nameInput.placeholder = "___________________";
  nameInput.value = userName;

  nameRow.appendChild(nameLabel);
  nameRow.appendChild(nameInput);

  const signatureRow = document.createElement("div");
  signatureRow.className = "user-field-row";

  const signatureLabel = document.createElement("label");
  signatureLabel.className = "user-field-label";
  signatureLabel.textContent = "Signature électronique :";

  const signatureCanvas = document.createElement("canvas");
  signatureCanvas.className = "signature-pad";
  signatureCanvas.width = 680;
  signatureCanvas.height = 150;

  const clearSignatureButton = document.createElement("button");
  clearSignatureButton.className = "btn btn-neutral";
  clearSignatureButton.type = "button";
  clearSignatureButton.textContent = "Modifier la signature";

  const cancelSignatureButton = document.createElement("button");
  cancelSignatureButton.className = "btn btn-neutral";
  cancelSignatureButton.type = "button";
  cancelSignatureButton.textContent = "Annuler la signature";

  signatureRow.appendChild(signatureLabel);
  signatureRow.appendChild(signatureCanvas);
  signatureRow.appendChild(clearSignatureButton);
  signatureRow.appendChild(cancelSignatureButton);

  const motifInput = document.createElement("input");
  motifInput.className = "input";
  motifInput.placeholder = "_____________________";

  const motifRow = document.createElement("div");
  motifRow.className = "user-field-row";

  const motifLabel = document.createElement("label");
  motifLabel.className = "user-field-label";
  motifLabel.textContent = "Motif (si refus) :";

  motifRow.appendChild(motifLabel);
  motifRow.appendChild(motifInput);

  const localRefs = {
    nameInput,
    signatureCanvas
  };

  const signButton = document.createElement("button");
  signButton.className = "btn btn-send";
  signButton.textContent = "Envoyer la signature";

  const declineButton = document.createElement("button");
  declineButton.className = "btn btn-decline";
  declineButton.textContent = "Refuser";

  signButton.addEventListener("click", async () => {
    await signDocument(doc, localRefs, refresh, [signButton, declineButton]);
  });

  declineButton.addEventListener("click", async () => {
    await declineDocument(doc, localRefs, motifInput, refresh, [signButton, declineButton]);
  });

  clearSignatureButton.addEventListener("click", () => {
    clearSignature(signatureCanvas);
  });

  cancelSignatureButton.addEventListener("click", () => {
    clearSignature(signatureCanvas);
    motifInput.value = "";
  });

  const actionRow = document.createElement("div");
  actionRow.className = "action-row";

  const downloadLink = document.createElement("a");
  downloadLink.className = "btn btn-doc";
  downloadLink.href = `${API_BASE_URL}/download/${doc.filename}`;
  downloadLink.target = "_blank";
  downloadLink.rel = "noreferrer";
  downloadLink.textContent = "Télécharger le document";

  actionRow.appendChild(signButton);
  actionRow.appendChild(declineButton);
  actionRow.appendChild(downloadLink);

  li.appendChild(title);
  li.appendChild(detailLabel);
  li.appendChild(detailText);
  li.appendChild(nameRow);
  li.appendChild(signatureRow);
  li.appendChild(actionRow);
  li.appendChild(motifRow);

  setupSignaturePad(signatureCanvas);

  return li;
}

async function fetchDocs(options) {
  const { role, listElement, adminTableBody, adminStatsRoot, userName, searchQuery } = options;
  if (listElement) {
    listElement.innerHTML = "";
  }

  let docsUrl = `${API_BASE_URL}/docs`;
  if (role === "user" && userName) {
    docsUrl += `?role=user&userName=${encodeURIComponent(userName)}`;
  }

  const response = await fetch(docsUrl);
  if (!response.ok) {
    if (role === "admin" && adminTableBody) {
      renderAdminTable([], adminTableBody, searchQuery);
    } else if (listElement) {
      listElement.innerHTML = "<li class=\"empty-state\">Impossible de charger les documents.</li>";
    }
    return;
  }

  const docs = await response.json();

  if (role === "admin") {
    renderAdminStats(docs, adminStatsRoot);
    renderAdminTable(docs, adminTableBody, searchQuery);
    return docs;
  }

  if (!Array.isArray(docs)) {
    return;
  }

  if (!userName) {
    listElement.innerHTML = "<li class=\"empty-state\">Indiquez votre nom pour voir votre document réservé.</li>";
    return;
  }

  if (!docs.length) {
    listElement.innerHTML = "<li class=\"empty-state\">Aucune publication ne vous est réservée pour le moment.</li>";
    return;
  }

  const doc = docs[0];
  listElement.appendChild(buildUserDocItem(doc, userName, async () => {
    await fetchDocs({ role: "user", listElement, userName });
  }));

  return docs;
}

async function uploadFile(fileInput, detailText, reservedForInput) {
  const file = fileInput.files[0];
  if (!file) {
    alert("Choisissez un fichier PDF");
    return false;
  }

  const reservedFor = reservedForInput.value.trim();
  if (!reservedFor) {
    alert("Indiquez le nom de l'utilisateur réservé");
    fileInput.value = "";
    return false;
  }

  const formData = new FormData();
  formData.append("pdf", file);
  formData.append("detailText", detailText);
  formData.append("reservedFor", reservedFor);

  const response = await fetch(`${API_BASE_URL}/upload`, {
    method: "POST",
    body: formData
  });

  if (!response.ok) {
    alert("Erreur lors de l'upload");
    return false;
  }

  fileInput.value = "";
  reservedForInput.value = "";
  return true;
}

function renderAdminView() {
  return `
    <section class="card admin-section admin-section-manage">
      <h2 class="section-title">Tableau de bord Admin</h2>
      <div id="adminStats" class="admin-stats-grid"></div>
      <input id="pdfFile" class="visually-hidden" type="file" accept="application/pdf" />
      <div class="user-field-row">
        <label class="user-field-label" for="reservedFor">👤 Nom user réservé</label>
        <input id="reservedFor" class="input" type="text" placeholder="Ex: Ali" />
      </div>
      <div class="user-field-row">
        <label class="user-field-label">📝 Détail de la décharge (ligne par ligne)</label>
        <div id="detailLines" class="detail-lines-editor"></div>
        <button id="addDetailLineBtn" class="btn btn-addline btn-sm" type="button">+ Ajouter une ligne</button>
      </div>
      <div class="upload-row">
        <button id="uploadBtn" class="btn btn-doc" type="button">📁 Choisir un document</button>
        <button id="sendDocBtn" class="btn btn-send" type="button" disabled>📤 Envoyer la décharge</button>
      </div>
      <p id="selectedFileLabel" class="selected-file-label">Aucun document sélectionné.</p>
    </section>

    <section class="card admin-section admin-section-history">
      <h2 class="section-title">📚 Historique des documents</h2>
      <div class="user-field-row admin-search-row">
        <input id="adminSearch" class="input" type="text" placeholder="🔎 Rechercher : utilisateur, document, statut, historique" />
      </div>
      <div class="table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>👤 Nom utilisateur</th>
              <th>📄 Document</th>
              <th>🎯 Statut</th>
              <th>🕘 Historique</th>
              <th>📥 Récupérer</th>
            </tr>
          </thead>
          <tbody id="adminDocsTableBody"></tbody>
        </table>
      </div>
    </section>
  `;
}

function renderUserView() {
  return `
    <section class="card">
      <h2 class="section-title">Votre décharge à traiter</h2>
      <div class="user-access-row">
        <input id="userLookupName" class="input" type="text" placeholder="Entrez votre nom" />
        <button id="loadUserDocBtn" class="btn btn-doc" type="button">Voir ma décharge</button>
      </div>
      <ul id="docs-list" class="docs-list"></ul>
    </section>
  `;
}

function mountApp(activeRole, searchParams) {
  const root = document.getElementById("root");
  const isAdmin = activeRole === "admin";

  root.innerHTML = `
    <div class="app-shell ${isAdmin ? "app-shell-admin" : "app-shell-user"}">
      <header class="hero">
        <h1 class="hero-title">${isAdmin ? "Tableau de bord Admin" : "Décharge en ligne"}</h1>
        <p class="hero-subtitle">${isAdmin ? "Gestion des documents partagés" : "Consultez, signez ou refusez la décharge partagée"}</p>
      </header>
      <main id="interfaceRoot"></main>
    </div>
  `;

  const interfaceRoot = document.getElementById("interfaceRoot");
  interfaceRoot.innerHTML = activeRole === "admin" ? renderAdminView() : renderUserView();

  if (isAdmin) {
    const fileInput = document.getElementById("pdfFile");
    const reservedForInput = document.getElementById("reservedFor");
    const detailLinesRoot = document.getElementById("detailLines");
    const addDetailLineButton = document.getElementById("addDetailLineBtn");
    const uploadButton = document.getElementById("uploadBtn");
    const sendDocButton = document.getElementById("sendDocBtn");
    const selectedFileLabel = document.getElementById("selectedFileLabel");
    const adminSearchInput = document.getElementById("adminSearch");
    const adminTableBody = document.getElementById("adminDocsTableBody");
    const adminStatsRoot = document.getElementById("adminStats");
    let adminDocsCache = [];

    const createDetailLineInput = (value = "") => {
      const row = document.createElement("div");
      row.className = "detail-line-row";

      const input = document.createElement("input");
      input.className = "input";
      input.type = "text";
      input.placeholder = "Ex: Libellé / Montant / Référence";
      input.value = value;

      const removeButton = document.createElement("button");
      removeButton.className = "btn btn-secondary btn-sm";
      removeButton.type = "button";
      removeButton.textContent = "-";

      removeButton.addEventListener("click", () => {
        row.remove();
        if (!detailLinesRoot.children.length) {
          detailLinesRoot.appendChild(createDetailLineInput());
        }
      });

      row.appendChild(input);
      row.appendChild(removeButton);
      return row;
    };

    const readDetailLines = () => {
      const inputs = Array.from(detailLinesRoot.querySelectorAll("input"));
      return inputs.map((input) => input.value.trim()).filter(Boolean);
    };

    const fillDetailLines = (lines) => {
      detailLinesRoot.innerHTML = "";
      if (!lines.length) {
        detailLinesRoot.appendChild(createDetailLineInput());
        return;
      }
      lines.forEach((line) => {
        detailLinesRoot.appendChild(createDetailLineInput(line));
      });
    };

    const resetAdminForm = () => {
      fileInput.value = "";
      reservedForInput.value = "";
      fillDetailLines([]);
      sendDocButton.disabled = true;
      selectedFileLabel.textContent = "Aucun document sélectionné.";
    };

    const refreshAdminDashboard = async () => {
      const docs = await fetchDocs({
        role: "admin",
        adminTableBody,
        adminStatsRoot,
        searchQuery: adminSearchInput.value
      });
      adminDocsCache = Array.isArray(docs) ? docs : [];
    };

    addDetailLineButton.addEventListener("click", () => {
      detailLinesRoot.appendChild(createDetailLineInput());
    });

    uploadButton.addEventListener("click", () => {
      fileInput.click();
    });

    fileInput.addEventListener("change", () => {
      const selectedFile = fileInput.files[0];
      if (!selectedFile) {
        sendDocButton.disabled = true;
        selectedFileLabel.textContent = "Aucun document sélectionné.";
        return;
      }
      sendDocButton.disabled = false;
      selectedFileLabel.textContent = `Document sélectionné : ${selectedFile.name}`;
    });

    sendDocButton.addEventListener("click", async () => {
      sendDocButton.disabled = true;
      const lines = readDetailLines();
      const detailText = lines.join("\n");
      const uploaded = await uploadFile(fileInput, detailText, reservedForInput);
      if (uploaded) {
        resetAdminForm();
        await refreshAdminDashboard();
      } else {
        const selectedFile = fileInput.files[0];
        sendDocButton.disabled = !selectedFile;
      }
    });

    adminSearchInput.addEventListener("input", () => {
      renderAdminTable(adminDocsCache, adminTableBody, adminSearchInput.value);
    });

    fillDetailLines([]);
    refreshAdminDashboard();
    return;
  }

  const docsList = document.getElementById("docs-list");
  const userLookupNameInput = document.getElementById("userLookupName");
  const loadUserDocButton = document.getElementById("loadUserDocBtn");

  const loadUserDoc = async () => {
    const userName = userLookupNameInput.value.trim();
    await fetchDocs({ role: "user", listElement: docsList, userName });
  };

  loadUserDocButton.addEventListener("click", loadUserDoc);

  userLookupNameInput.addEventListener("keydown", async (event) => {
    if (event.key === "Enter") {
      await loadUserDoc();
    }
  });

  const urlUserName = searchParams.get("user") || "";
  if (urlUserName) {
    userLookupNameInput.value = urlUserName;
    fetchDocs({ role: "user", listElement: docsList, userName: urlUserName });
  } else {
    fetchDocs({ role: "user", listElement: docsList, userName: "" });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const queryParams = new URLSearchParams(window.location.search);
  const roleFromUrl = queryParams.get("role") === "admin" ? "admin" : "user";
  mountApp(roleFromUrl, queryParams);
});
