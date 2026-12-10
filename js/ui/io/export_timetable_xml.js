import { localDateYmd, schoolSlug } from "./export_filename.js";
import { writeTimetableXml } from "../../xml/write_timetable_xml.js";
import "../state.js";
import "../ribbon/topbar.js";

(function () {
  "use strict";
  const APP = window.APP;
  const notify = window._chrxNotify || console.log;

  function exportFromTemplate(school) {
    return writeTimetableXml(school, school._meta?.sourceText);
  }

  function exportSynthesized(school) {
    return writeTimetableXml(school);
  }

  function downloadBlob(text, filename) {
    const blob = new Blob([text], { type: "application/xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function exportTimetableXml() {
    const school = APP.school;
    if (!school) { notify("Open a timetable first.", "error"); return; }
    try {
      const xml = exportFromTemplate(school);
      const filename = `${schoolSlug(school)}-${localDateYmd()}-export.xml`;
      downloadBlob(xml, filename);
      notify("Exported " + filename);
    } catch (error) {
      notify("Could not export the timetable. " + error.message, "error");
    }
  }

  window.addEventListener("app:export-timetable-xml", exportTimetableXml);
  APP.io = APP.io || {};
  APP.io.exportTimetableXml = exportTimetableXml;
  APP.io.exportFromTemplate = exportFromTemplate;
  APP.io.exportSynthesized = exportSynthesized;
})();
