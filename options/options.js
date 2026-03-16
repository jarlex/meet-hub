// Options Page Logic — Meet Hub

(function () {
  "use strict";

  // --- Constants ---
  // config.js is loaded before this script via <script> tag and exposes globals:
  //   STORAGE_KEY, DEFAULT_CONFIG, DEFAULT_ROOMS, ROOM_CODE_REGEX, etc.
  // We use those globals directly, with inline fallbacks if config.js hasn't loaded yet.

  var storageKey = (typeof STORAGE_KEY !== "undefined") ? STORAGE_KEY : "meetHubConfig";
  var roomCodeRegex = (typeof ROOM_CODE_REGEX !== "undefined") ? ROOM_CODE_REGEX : /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
  var TOPIC_REGEX = /^[a-zA-Z0-9\-]+$/;

  // Fallback defaults if config.js globals are not available
  var FALLBACK_CONFIG = {
    ntfyTopic: "",
    displayName: "",
    rooms: [
      { name: "Sala General", code: "abc-defg-hij" },
      { name: "Sala Dev", code: "xyz-uvwq-rst" },
    ],
  };

  // --- DOM refs ---

  const form = document.getElementById("config-form");
  const ntfyTopicInput = document.getElementById("ntfy-topic");
  const ntfyTopicError = document.getElementById("ntfy-topic-error");
  const displayNameInput = document.getElementById("display-name");
  const displayNameError = document.getElementById("display-name-error");
  const roomListContainer = document.getElementById("room-list");
  const addRoomBtn = document.getElementById("add-room-btn");
  const saveStatus = document.getElementById("save-status");

  // --- State ---

  let rooms = [];

  // --- Config loading ---

  function getDefaults() {
    // Use DEFAULT_CONFIG from config.js if available (Phase 1 globals)
    if (typeof DEFAULT_CONFIG !== "undefined" && DEFAULT_CONFIG) {
      return {
        ntfyTopic: DEFAULT_CONFIG.ntfyTopic || "",
        displayName: DEFAULT_CONFIG.displayName || "",
        rooms: Array.isArray(DEFAULT_CONFIG.rooms)
          ? DEFAULT_CONFIG.rooms.map(function (r) { return { name: r.name, code: r.code }; })
          : FALLBACK_CONFIG.rooms,
      };
    }
    return FALLBACK_CONFIG;
  }

  function loadConfig(callback) {
    chrome.storage.local.get(storageKey, function (result) {
      var config = result[storageKey];

      if (!config) {
        // First load — populate from defaults
        config = getDefaults();
        var data = {};
        data[storageKey] = config;
        chrome.storage.local.set(data);
      }

      ntfyTopicInput.value = config.ntfyTopic || "";
      displayNameInput.value = config.displayName || "";
      rooms = Array.isArray(config.rooms) ? config.rooms.slice() : [];

      renderRooms();

      if (typeof callback === "function") {
        callback();
      }
    });
  }

  // --- Room list rendering ---

  function renderRooms() {
    roomListContainer.innerHTML = "";

    rooms.forEach(function (room, index) {
      var row = document.createElement("div");
      row.className = "room-row";

      // Name field
      var nameField = document.createElement("div");
      nameField.className = "room-field room-name-field";
      var nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.placeholder = "Nombre de la sala";
      nameInput.value = room.name || "";
      nameInput.dataset.index = index;
      nameInput.dataset.field = "name";
      nameInput.addEventListener("input", function () {
        rooms[index].name = this.value;
      });
      var nameError = document.createElement("span");
      nameError.className = "field-error";
      nameError.id = "room-name-error-" + index;
      nameField.appendChild(nameInput);
      nameField.appendChild(nameError);

      // Code field
      var codeField = document.createElement("div");
      codeField.className = "room-field room-code-field";
      var codeInput = document.createElement("input");
      codeInput.type = "text";
      codeInput.placeholder = "abc-defg-hij";
      codeInput.value = room.code || "";
      codeInput.dataset.index = index;
      codeInput.dataset.field = "code";
      codeInput.addEventListener("input", function () {
        rooms[index].code = this.value.toLowerCase().trim();
      });
      var codeError = document.createElement("span");
      codeError.className = "field-error";
      codeError.id = "room-code-error-" + index;
      codeField.appendChild(codeInput);
      codeField.appendChild(codeError);

      // Remove button
      var removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn-remove";
      removeBtn.textContent = "\u00D7";
      removeBtn.title = "Eliminar sala";
      removeBtn.addEventListener("click", function () {
        removeRoom(index);
      });

      row.appendChild(nameField);
      row.appendChild(codeField);
      row.appendChild(removeBtn);
      roomListContainer.appendChild(row);
    });
  }

  // --- Add / Remove rooms ---

  function addRoom() {
    rooms.push({ name: "", code: "" });
    renderRooms();

    // Focus the new name input
    var rows = roomListContainer.querySelectorAll(".room-row");
    if (rows.length > 0) {
      var lastRow = rows[rows.length - 1];
      var nameInput = lastRow.querySelector('input[data-field="name"]');
      if (nameInput) nameInput.focus();
    }
  }

  function removeRoom(index) {
    rooms.splice(index, 1);
    renderRooms();
  }

  // --- Validation ---

  function clearErrors() {
    ntfyTopicInput.classList.remove("input-error");
    ntfyTopicError.textContent = "";
    displayNameInput.classList.remove("input-error");
    displayNameError.textContent = "";

    var roomErrors = roomListContainer.querySelectorAll(".field-error");
    roomErrors.forEach(function (el) { el.textContent = ""; });

    var roomInputs = roomListContainer.querySelectorAll("input");
    roomInputs.forEach(function (el) { el.classList.remove("input-error"); });
  }

  function validate() {
    clearErrors();
    var valid = true;

    // Validate ntfy topic
    var topic = ntfyTopicInput.value.trim();
    if (!topic) {
      ntfyTopicError.textContent = "El topico es requerido.";
      ntfyTopicInput.classList.add("input-error");
      valid = false;
    } else if (!TOPIC_REGEX.test(topic)) {
      ntfyTopicError.textContent = "Solo letras, numeros y guiones.";
      ntfyTopicInput.classList.add("input-error");
      valid = false;
    }

    // Validate display name
    var displayName = displayNameInput.value.trim();
    if (!displayName) {
      displayNameError.textContent = "El nombre es requerido.";
      displayNameInput.classList.add("input-error");
      valid = false;
    }

    // Validate rooms
    rooms.forEach(function (room, index) {
      var nameError = document.getElementById("room-name-error-" + index);
      var codeError = document.getElementById("room-code-error-" + index);
      var row = roomListContainer.querySelectorAll(".room-row")[index];
      if (!row) return;

      var nameInput = row.querySelector('input[data-field="name"]');
      var codeInput = row.querySelector('input[data-field="code"]');

      if (!room.name || !room.name.trim()) {
        if (nameError) nameError.textContent = "Nombre requerido.";
        if (nameInput) nameInput.classList.add("input-error");
        valid = false;
      }

      var code = (room.code || "").trim().toLowerCase();
      if (!code) {
        if (codeError) codeError.textContent = "Codigo requerido.";
        if (codeInput) codeInput.classList.add("input-error");
        valid = false;
      } else if (!roomCodeRegex.test(code)) {
        if (codeError) codeError.textContent = "Formato: abc-defg-hij";
        if (codeInput) codeInput.classList.add("input-error");
        valid = false;
      }
    });

    return valid;
  }

  // --- Save ---

  function showStatus(message, type) {
    saveStatus.textContent = message;
    saveStatus.className = "save-status visible " + type;

    setTimeout(function () {
      saveStatus.classList.remove("visible");
    }, 3000);
  }

  function validateAndSave() {
    if (!validate()) {
      showStatus("Corrige los errores antes de guardar.", "error");
      return;
    }

    // Build clean config
    var config = {
      ntfyTopic: ntfyTopicInput.value.trim(),
      displayName: displayNameInput.value.trim(),
      rooms: rooms.map(function (r) {
        return {
          name: r.name.trim(),
          code: r.code.trim().toLowerCase(),
        };
      }),
    };

    var data = {};
    data[storageKey] = config;

    chrome.storage.local.set(data, function () {
      if (chrome.runtime.lastError) {
        showStatus("Error al guardar: " + chrome.runtime.lastError.message, "error");
        return;
      }
      showStatus("Guardado correctamente.", "success");
    });
  }

  // --- Event listeners ---

  document.addEventListener("DOMContentLoaded", function () {
    loadConfig();
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    validateAndSave();
  });

  addRoomBtn.addEventListener("click", function () {
    addRoom();
  });
})();
