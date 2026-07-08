import { Controller } from "@hotwired/stimulus"
import "trix"

// =========================================================================
// 1. STANDALONE STORAGE ENGINE (IndexedDB Service)
// =========================================================================
class EditorDB {
  constructor(dbName = "JottedDB", version = 2, storeName = "notes") {
    this.dbName = dbName
    this.dbVersion = version
    this.storeName = storeName
    this.db = null
  }

  init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.dbVersion)

      request.onupgradeneeded = (event) => {
        const db = event.target.result
        if (db.objectStoreNames.contains(this.storeName)) {
          db.deleteObjectStore(this.storeName)
        }
        db.createObjectStore(this.storeName, { keyPath: "id" })
      }

      request.onsuccess = (event) => {
        this.db = event.target.result
        resolve(this.db)
      }

      request.onerror = (event) => {
        console.error("IndexedDB initialization error:", event.target.errorCode)
        reject(event.target.errorCode)
      }
    })
  }

  getAllNotes() {
    return new Promise((resolve) => {
      if (!this.db) return resolve([])
      const transaction = this.db.transaction([this.storeName], "readonly")
      const store = transaction.objectStore(this.storeName)
      const request = store.getAll()
      request.onsuccess = () => resolve(request.result || [])
    })
  }

  getNote(id) {
    return new Promise((resolve) => {
      if (!this.db) return resolve(null)
      const transaction = this.db.transaction([this.storeName], "readonly")
      const store = transaction.objectStore(this.storeName)
      const request = store.get(id)
      request.onsuccess = () => resolve(request.result)
    })
  }

  saveNote(noteData) {
    return new Promise((resolve) => {
      if (!this.db) return resolve(false)
      const transaction = this.db.transaction([this.storeName], "readwrite")
      const store = transaction.objectStore(this.storeName)
      const request = store.put(noteData)
      request.onsuccess = () => resolve(true)
    })
  }

  deleteNote(id) {
    return new Promise((resolve) => {
      if (!this.db) return resolve(false)
      const transaction = this.db.transaction([this.storeName], "readwrite")
      const store = transaction.objectStore(this.storeName)
      const request = store.delete(id)
      request.onsuccess = () => resolve(true)
    })
  }
}

// =========================================================================
// 2. GLOBAL TRIX SCHEMA REGISTRATION
// =========================================================================
if (window.Trix) {
  configureTrixAttributes()
} else {
  document.addEventListener("trix-initialize", () => {
    configureTrixAttributes()
  })
}

function configureTrixAttributes() {
  if (window.Trix.config && !window.Trix.config.textAttributes.highlightColor) {
    window.Trix.config.textAttributes.highlightColor = {
      styleProperty: "backgroundColor",
      inheritable: true
    }
    console.log("🎯 Trix Global Highlight Schema Whitelist injected!");
  }
}

// =========================================================================
// 3. MAIN WORKSPACE UI CONTROLLER
// =========================================================================
export default class extends Controller {
  static targets = ["list", "editor", "id", "title", "content", "emptyState", "wordCount", "colorMenu", "sidebar", "saveIndicator", "confirmDialog", "confirmMessage", "readOnlyToggle", "dockPanel", "editorActions"]

  async connect() {
    this.currentZoom = 0.95

    this.isDirty = false
    this._suppressDirty = false
    this.readOnly = false

    this.storage = new EditorDB()
    try {
      await this.storage.init()
      this.loadNotes()
    } catch (e) {
      console.error("Failed to connect to storage engine:", e)
    }

    this.onTrixChange = (event) => {
      this.updateWordCount(event.target)
      this.markDirty()
    }
    this.element.addEventListener("trix-change", this.onTrixChange)
  }

  onTrixInit() {
    this.updateWordCount()
  }

  markDirty() {
    if (this._suppressDirty) return
    this.isDirty = true
    this.updateSaveIndicator()
  }

  markClean() {
    this.isDirty = false
    this.updateSaveIndicator()
  }

  updateSaveIndicator() {
    if (!this.hasSaveIndicatorTarget) return
    this.saveIndicatorTarget.classList.toggle("btn-jb-success", !this.isDirty)
    this.saveIndicatorTarget.classList.toggle("btn-jb-unsaved", this.isDirty)
    this.saveIndicatorTarget.textContent = this.isDirty ? "Commit Changes" : "Saved"
  }

  toggleSidebar() {
    if (this.hasSidebarTarget) {
      this.sidebarTarget.classList.toggle("sidebar-visible")
    }
  }

  get trixEditor() {
    return this.element.querySelector("trix-editor")
  }

  // --- INTERFACE EVENTS & TEXT FORMATTING ---
  applyFormat(event) {
    const format = event.currentTarget.dataset.formatType
    const value = event.currentTarget.dataset.value

    console.log(`💥 DOCK CLICKED: Type = "${format}", Value = "${value}"`);

    if (!this.trixEditor) {
      console.error("❌ ERROR: Could not find trix-editor node in DOM!");
      return
    }
    const editor = this.trixEditor.editor
    const range = format === "highlight" ? editor.getSelectedRange() : null
    this.trixEditor.focus()
    if (range) {
      editor.setSelectedRange(range)
    }

    switch(format) {
      case "bold":
        editor.attributeIsActive("bold") ? editor.deactivateAttribute("bold") : editor.activateAttribute("bold")
        break
      case "ordered_list":
        editor.attributeIsActive("ordered_list") ? editor.deactivateAttribute("ordered_list") : editor.activateAttribute("ordered_list")
        break
      case "bullet":
        editor.attributeIsActive("bullet") ? editor.deactivateAttribute("bullet") : editor.activateAttribute("bullet")
        break
      case "code":
        editor.attributeIsActive("code") ? editor.deactivateAttribute("code") : editor.activateAttribute("code")
        break
      case "highlight":
        editor.activateAttribute("highlightColor", value)
        editor.setSelectedRange([range[1], range[1]])
        editor.deactivateAttribute("highlightColor")

        if (this.hasColorMenuTarget) this.colorMenuTarget.hidden = true
        break
      case "size":
        if (value === "up" && this.currentZoom < 1.5) this.currentZoom += 0.10
        if (value === "down" && this.currentZoom > 0.75) this.currentZoom -= 0.10
        this.trixEditor.style.setProperty("--jb-editor-font-size", `${this.currentZoom}rem`)
        break
    }
  }

  toggleReadOnly() {
    this.readOnly = !this.readOnly
    this.applyReadOnlyState()
  }

  applyReadOnlyState() {
    const editor = this.trixEditor
    if (!editor) return

    if (this.readOnly) {
      editor.setAttribute("contenteditable", "false")
      this.titleTarget.setAttribute("readonly", "readonly")
      this.titleTarget.classList.add("opacity-70")

      if (this.hasReadOnlyToggleTarget) {
        this.readOnlyToggleTarget.classList.remove("edit-mode")
        this.readOnlyToggleTarget.title = "Switch to edit mode"
      }

      if (this.hasDockPanelTarget) this.dockPanelTarget.hidden = true
      if (this.hasEditorActionsTarget) this.editorActionsTarget.hidden = true
    } else {
      editor.setAttribute("contenteditable", "true")
      this.titleTarget.removeAttribute("readonly")
      this.titleTarget.classList.remove("opacity-70")

      if (this.hasReadOnlyToggleTarget) {
        this.readOnlyToggleTarget.classList.add("edit-mode")
        this.readOnlyToggleTarget.title = "Switch to read-only mode"
      }

      if (this.hasDockPanelTarget) this.dockPanelTarget.hidden = false
      if (this.hasEditorActionsTarget) this.editorActionsTarget.hidden = false
    }
  }

  toggleColorMenu() {
    this.colorMenuTarget.hidden = !this.colorMenuTarget.hidden
  }

  closeColorMenuOutside(event) {
    if (this.colorMenuTarget.contains(event.target) || event.target.closest('[data-action*="toggleColorMenu"]')) {
      return
    }
    this.colorMenuTarget.hidden = true
  }

  updateWordCount(editorElementOrEvent = null) {
    let targetEditor = editorElementOrEvent instanceof Event ? editorElementOrEvent.target : editorElementOrEvent
    const editor = targetEditor || this.trixEditor
    if (!editor || !editor.editor) return

    const text = editor.editor.getDocument().toString().trim()
    const wordCount = text ? text.split(/\s+/).length : 0
    if (this.hasWordCountTarget) {
      this.wordCountTarget.textContent = `${wordCount} words · ${text.length} chars`
    }
  }

  // --- VIEW ORCHESTRATION ---
  async loadNotes() {
    const notes = await this.storage.getAllNotes()
    const activeId = this.idTarget.value

    this.listTarget.innerHTML = notes.map(note => {
      const isActive = note.id === activeId ? "active-note" : ""
      return `
        <button type="button" class="jb-tree-item ${isActive}" data-action="click->notes#selectNote" data-note-id="${note.id}">
          <span class="d-block text-truncate" style="font-size: 0.9rem;">📄 ${note.title || 'Untitled_Note.md'}</span>
        </button>
      `
    }).join("")
  }

  createNewNote() {
    this.emptyStateTarget.classList.add("hidden")
    this.editorTarget.classList.remove("hidden")

    this.idTarget.value = crypto.randomUUID()
    this.titleTarget.value = "Untitled_Note.md"

    this._suppressDirty = true
    if (this.trixEditor) {
      this.trixEditor.editor.loadHTML("")
      this.updateWordCount(this.trixEditor)
    }
    this._suppressDirty = false
    this.markClean()

    if (this.readOnly) {
      this.readOnly = false
      this.applyReadOnlyState()
    }

    this.titleTarget.focus()

    if (window.innerWidth < 1024 && this.hasSidebarTarget) {
      this.sidebarTarget.classList.remove("sidebar-visible")
    }
  }

  async selectNote(event) {
    const id = event.currentTarget.dataset.noteId
    const note = await this.storage.getNote(id)
    if (!note) return

    this.emptyStateTarget.classList.add("hidden")
    this.editorTarget.classList.remove("hidden")

    this.idTarget.value = note.id
    this.titleTarget.value = note.title

    this._suppressDirty = true
    if (this.trixEditor) {
      this.trixEditor.editor.loadHTML(note.content || "")
      this.updateWordCount(this.trixEditor)
    }
    this._suppressDirty = false
    this.markClean()
    this.loadNotes()

    if (!this.readOnly) {
      this.readOnly = true
      this.applyReadOnlyState()
    }

    if (window.innerWidth < 1024 && this.hasSidebarTarget) {
      this.sidebarTarget.classList.remove("sidebar-visible")
    }
  }

  async saveNote() {
    const noteData = {
      id: this.idTarget.value,
      title: this.titleTarget.value || "Untitled_Note.md",
      content: this.contentTarget.value,
      updatedAt: new Date().toISOString()
    }

    await this.storage.saveNote(noteData)
    this.markClean()
    this.loadNotes()
  }

  showConfirmDialog(message) {
    return new Promise((resolve) => {
      this._confirmResolve = resolve
      this.confirmMessageTarget.textContent = message
      this.confirmDialogTarget.classList.add("modal-open")
    })
  }

  confirmYes() {
    this.confirmDialogTarget.classList.remove("modal-open")
    if (this._confirmResolve) {
      this._confirmResolve(true)
      this._confirmResolve = null
    }
  }

  confirmNo() {
    this.confirmDialogTarget.classList.remove("modal-open")
    if (this._confirmResolve) {
      this._confirmResolve(false)
      this._confirmResolve = null
    }
  }

  async deleteNote() {
    const id = this.idTarget.value
    if (!id) return

    const confirmed = await this.showConfirmDialog("Are you sure you want to delete this note? This cannot be undone.")
    if (!confirmed) return

    await this.storage.deleteNote(id)
    this.loadNotes()
    this.editorTarget.classList.add("hidden")
    this.emptyStateTarget.classList.remove("hidden")
  }
}
