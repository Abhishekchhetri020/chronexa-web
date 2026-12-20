// Keep the live dialog in its scrim. Only geometry changes during a drag.
export function workingWindow(panel, head) {
  if (!head) return;
  const original = panel.style.cssText;
  const control = document.createElement("button");
  control.type = "button";
  control.className = "cx-window-control";
  control.title = "Drag title or use arrows to move · Shift + arrows to resize · Click to reset";
  control.setAttribute("aria-label", control.title);
  control.textContent = "⠿";
  head.prepend(control);
  head.classList.add("cx-window-head");
  panel.classList.add("cx-window");
  const limit = (v,min,max) => Math.min(max,Math.max(min,v));
  let rect;
  function apply({x,y,width,height}) {
    const maxW = Math.max(200, innerWidth - 12);
    const maxH = Math.max(160, innerHeight - 12);
    const minW = Math.min(panel.matches(".chrx-ent-panel") ? 740 : 390, maxW);
    const minH = Math.min(240, maxH);
    const w = limit(width, minW, maxW);
    const h = limit(height, minH, maxH);
    const left = limit(x, 6, Math.max(6, innerWidth - w - 6));
    const top = limit(y, 6, Math.max(6, innerHeight - h - 6));
    rect = {x:left,y:top,width:w,height:h};
    Object.assign(panel.style,{position:"fixed",margin:"0",boxSizing:"border-box",
      left:left+"px",top:top+"px",width:w+"px",height:h+"px",
      maxHeight:(innerHeight-top-6)+"px",maxWidth:(innerWidth-left-6)+"px",animation:"none"});
  }
  const fit = () => {
    if (!panel.isConnected) {
      cleanup();
      return;
    }
    if (rect) apply(panel.getBoundingClientRect());
  };
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
  let resizeBound = false;
  function bindViewportFit() {
    if (panel.parentElement) observer?.observe(panel.parentElement);
    if (!resizeBound) {
      resizeBound = true;
      window.addEventListener("resize", fit);
    }
  }
  function cleanup() {
    observer?.disconnect();
    if (resizeBound) {
      resizeBound = false;
      window.removeEventListener("resize", fit);
    }
  }
  let moved = false;
  control.onclick = () => {
    if (moved) return;
    cleanup();
    rect = null;
    panel.style.cssText = original;
  };
  function change(start,dx,dy,size) {
    bindViewportFit();
    const {x,y,width,height} = start;
    if (size) apply({x,y,width:Math.min(innerWidth-x-6,width+dx),height:Math.min(innerHeight-y-6,height+dy)});
    else apply({x:x+dx,y:y+dy,width,height});
  }
  control.onkeydown = e => {
    moved = false;
    const delta = {ArrowUp:[0,-16],ArrowDown:[0,16],ArrowLeft:[-16,0],ArrowRight:[16,0]}[e.key];
    if (!delta) return;
    e.preventDefault(); e.stopPropagation();
    change(panel.getBoundingClientRect(),...delta,e.shiftKey);
  };
  head.addEventListener("pointerdown", e => {
    if (e.button || (e.target !== control && e.target.closest("button,input,select,a,textarea"))) return;
    moved = false;
    const start = panel.getBoundingClientRect();
    const target = e.target === control ? control : head;
    target.setPointerCapture(e.pointerId);
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX-e.clientX, dy = ev.clientY-e.clientY;
      if (!moved && Math.hypot(dx,dy)<3) return;
      moved = true;
      change(start,dx,dy,false);
    };
    target.addEventListener("pointermove",move);
    target.addEventListener("lostpointercapture",()=>target.removeEventListener("pointermove",move),{once:true});
  });
}
