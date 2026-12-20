import {displayFor,setDisplay} from "../components/view_display.js";
export function revealEntity(axis, id) {
  const school=window.APP.school;
  const display=displayFor(school);
  const ids=display?.rows?.[axis];
  if(Array.isArray(ids) && ids.length && !ids.includes(id)){
    setDisplay(school,{...display,rows:{...display.rows,[axis]:[]}});
    window._chrxNotify?.("Showing all rows to reveal this result");
  }
  const state = window.APP.editor;
  state.focusRowByPerspective ||= {};
  state.focusRowByPerspective[axis] = id;
  state.perspective = axis;
  const host = document.getElementById("editor-root");
  window.Editor.render(host);
  const row = host.querySelector('.chrx-row[data-row="' + CSS.escape(id) + '"]');
  if (row) {
    row.tabIndex = -1;
    row.focus({preventScroll:true});
    row.scrollIntoView({block:"center"});
    if (row.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      row.animate([{backgroundColor:"#12ac9938"},{backgroundColor:"transparent"}],{duration:1300});
  }
  window.dispatchEvent(new CustomEvent("app:editor-perspective", {detail:{perspective:axis}}));
}
