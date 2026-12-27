/* "Where this lesson can go" — real constraint evaluation via checkPlacement
 * inside checkTogether (js/solver/constraints.js). Never an approximation.
 *
 * Returns one light per teaching slot (42 on a 6x7 school):
 *   here   - the card's current slot
 *   green  - can move to an empty slot, OR cleanly swap with one lesson
 *   yellow - our lesson fits here, but the occupying lesson cannot swap back
 *   grey   - our lesson cannot go here (hard rule or locked card)
 */
import { checkPlacement, checkTogether } from "../../solver/constraints.js";
import { cardPeriodReader } from "../../solver/card_patterns.js";

function getTeachingPeriods(school) {
  const bell = school?.bell?.periods;
  if (Array.isArray(bell) && bell.length) {
    const teaching = bell
      .filter(p => p && p.isTeaching !== false && Number.isFinite(Number(p.index)) && Number(p.index) > 0)
      .map(p => Number(p.index))
      .sort((a, b) => a - b);
    if (teaching.length) return teaching;
  }
  return [1, 2, 3, 4, 5, 6, 7];
}

function getLesson(school, lessonId) {
  return school?._idx?.lessonById?.[lessonId]
    || (school?.lessons || []).find(l => l.id === lessonId)
    || null;
}

function occurrenceCards(school, card, lesson) {
  const cards = school?.cards || [];
  const span = Math.max(1, Number(card.span || lesson?.lessonLength || lesson?.periodsPerCard || (lesson?.isLabDouble ? 2 : 1)) || 1);
  if (span <= 1) return [card];
  // Per-period storage: gather contiguous cards of the same lesson on the same day.
  const sameDay = cards.filter(c => c.lessonId === card.lessonId && c.day === card.day);
  if (sameDay.length <= 1) return [card];
  const byP = new Map(sameDay.map(c => [c.period, c]));
  let start = card.period;
  while (byP.has(start - 1) && (card.period - (start - 1)) < span) start--;
  const group = [];
  for (let p = start; p < start + span; p++) {
    if (byP.has(p)) group.push(byP.get(p));
  }
  return group.length ? group : [card];
}

function cardCovers(periodsOf, lesson, card, targetPeriods) {
  const ps = periodsOf(lesson, card);
  for (const p of ps) {
    if (targetPeriods.includes(p)) return true;
  }
  return false;
}

/**
 * Evaluate every teaching slot (d, p) for a placed card using the real checker.
 * @returns {{ days: number, periods: number[], slots: Array<object> }}
 */
export function evaluateWhereCanGo(school, card) {
  const nDays = Math.max(1, Math.min(7, Number(school?.daysPerWeek) || 6));
  const periods = getTeachingPeriods(school);
  const lesson = card ? getLesson(school, card.lessonId) : null;
  if (!school || !card || !lesson) {
    return { days: nDays, periods, slots: [] };
  }

  const allCards = school.cards || [];
  const selfGroup = occurrenceCards(school, card, lesson);
  const selfSet = new Set(selfGroup);
  const origDay = Number(card.day);
  const origPeriod = Math.min(...selfGroup.map(c => Number(c.period)));
  const span = Math.max(
    selfGroup.length,
    Number(card.span || lesson.lessonLength || lesson.periodsPerCard || (lesson.isLabDouble ? 2 : 1)) || 1
  );
  const roomId = card.classroomId || lesson.preferredRoomId || null;
  const myClasses = new Set(lesson.classIds || []);

  const cardsWithoutSelf = allCards.filter(c => !selfSet.has(c));
  const periodsOf = cardPeriodReader(cardsWithoutSelf);
  const baseSchool = { ...school, cards: cardsWithoutSelf };

  // Index cards by day for fast lookup of class-occupying cards.
  const byDay = Array.from({ length: nDays }, () => []);
  for (const c of cardsWithoutSelf) {
    if (c.day >= 0 && c.day < nDays) byDay[c.day].push(c);
  }

  const slots = [];

  // Pass 1: evaluate empty slots together in one shared checkTogether pass.
  const pendingOccupied = [];
  checkTogether(baseSchool, () => {
    for (let d = 0; d < nDays; d++) {
      for (const p of periods) {
        if (d === origDay && p >= origPeriod && p < origPeriod + span) {
          slots.push({
            day: d,
            period: p,
            status: "here",
            kind: "here",
            reason: "Current period",
          });
          continue;
        }
        const targetPeriods = Array.from({ length: span }, (_, i) => p + i);
        if (targetPeriods.some(tp => !periods.includes(tp))) {
          slots.push({
            day: d,
            period: p,
            status: "grey",
            kind: "blocked",
            reason: "Not enough consecutive teaching periods",
          });
          continue;
        }

        // Find any cards occupying our class(es) in targetPeriods on day d.
        const occupying = [];
        for (const other of byDay[d]) {
          const otherLesson = getLesson(school, other.lessonId);
          if (!otherLesson) continue;
          const sharesClass = (otherLesson.classIds || []).some(cid => myClasses.has(cid));
          if (!sharesClass) continue;
          if (cardCovers(periodsOf, otherLesson, other, targetPeriods)) {
            occupying.push(other);
          }
        }

        if (occupying.length === 0) {
          const cand = { lessonId: lesson.id, day: d, period: p, classroomId: roomId, span };
          const res = checkPlacement(baseSchool, lesson.id, d, p, roomId, cand);
          if (res.hard.length === 0) {
            slots.push({
              day: d,
              period: p,
              status: "green",
              kind: "move",
              reason: res.soft.length ? `Can move here (${res.soft[0]})` : "Can move here",
            });
          } else {
            slots.push({
              day: d,
              period: p,
              status: "grey",
              kind: "blocked",
              reason: res.hard[0],
            });
          }
        } else {
          const idx = slots.length;
          slots.push(null);
          pendingOccupied.push({ idx, d, p, occupying });
        }
      }
    }
  });

  // Pass 2: evaluate occupied slots (check if our lesson fits once cleared, and if 1-for-1 swap works).
  for (const item of pendingOccupied) {
    const { idx, d, p, occupying } = item;
    if (occupying.some(c => c.locked)) {
      slots[idx] = {
        day: d,
        period: p,
        status: "grey",
        kind: "blocked",
        reason: "Locked lesson in this period",
      };
      continue;
    }

    // Expand occupying to full occurrences so doubles stay intact.
    const occExpanded = new Set();
    const occLessons = new Set();
    for (const oc of occupying) {
      const ol = getLesson(school, oc.lessonId);
      occLessons.add(oc.lessonId);
      for (const part of occurrenceCards(school, oc, ol)) occExpanded.add(part);
    }

    const occList = Array.from(occExpanded);
    const cardsCleared = cardsWithoutSelf.filter(c => !occExpanded.has(c));
    const clearedSchool = { ...school, cards: cardsCleared };
    const candA = { lessonId: lesson.id, day: d, period: p, classroomId: roomId, span };

    const resA = checkTogether(clearedSchool, () =>
      checkPlacement(clearedSchool, lesson.id, d, p, roomId, candA)
    );

    if (resA.hard.length > 0) {
      slots[idx] = {
        day: d,
        period: p,
        status: "grey",
        kind: "blocked",
        reason: resA.hard[0],
      };
      continue;
    }

    // Our lesson CAN go here if the occupying card(s) move! Check clean 1-for-1 swap.
    let canSwap = false;
    let swapReason = "";
    let swapLesson = null;
    let swapCards = null;

    if (occLessons.size === 1) {
      const occLessonId = Array.from(occLessons)[0];
      swapLesson = getLesson(school, occLessonId);
      const occSpan = Math.max(
        occList.length,
        Number(occList[0]?.span || swapLesson?.lessonLength || swapLesson?.periodsPerCard || (swapLesson?.isLabDouble ? 2 : 1)) || 1
      );
      if (swapLesson && occSpan === span) {
        swapCards = occList;
        const occRoomId = occList[0].classroomId || swapLesson.preferredRoomId || null;
        const movedA = selfGroup.map((c, i) => ({ ...c, day: d, period: p + i }));
        const movedB = occList.map((c, i) => ({ ...c, day: origDay, period: origPeriod + i }));
        const swappedSchool = { ...school, cards: [...cardsCleared, ...movedA, ...movedB] };
        const [chkA, chkB] = checkTogether(swappedSchool, () => [
          checkPlacement(swappedSchool, lesson.id, d, p, roomId, movedA[0]),
          checkPlacement(swappedSchool, swapLesson.id, origDay, origPeriod, occRoomId, movedB[0]),
        ]);
        if (chkA.hard.length === 0 && chkB.hard.length === 0) {
          canSwap = true;
        } else {
          swapReason = chkB.hard[0] || chkA.hard[0] || "Another teacher is busy";
        }
      } else {
        swapReason = "Different lesson length";
      }
    } else {
      swapReason = "Multiple lessons share this period";
    }

    if (canSwap) {
      const subj = school._idx?.subjectById?.[swapLesson.subjectId];
      const sName = subj?.name || subj?.abbr || "lesson";
      slots[idx] = {
        day: d,
        period: p,
        status: "green",
        kind: "swap",
        swapLessonId: swapLesson.id,
        swapCards,
        reason: `Swaps cleanly with ${sName}`,
      };
    } else {
      slots[idx] = {
        day: d,
        period: p,
        status: "yellow",
        kind: "displace",
        displaceCards: occList,
        reason: swapReason || "Possible, but another teacher is busy",
      };
    }
  }

  return { days: nDays, periods, slots, origDay, origPeriod, span };
}

/**
 * Execute a move, swap, or displace from a light click via APP.mutate (fully undoable).
 */
export function executeWhereCanGo(school, card, slot) {
  const APP = window.APP;
  if (!APP || !school || !card || !slot) return false;
  if (slot.status === "grey" || slot.status === "here") return false;

  const lesson = getLesson(school, card.lessonId);
  if (!lesson) return false;
  const selfGroup = occurrenceCards(school, card, lesson);
  const origDay = Number(card.day);
  const origPeriod = Math.min(...selfGroup.map(c => Number(c.period)));
  const selfKeys = new Set(selfGroup.map(c => `${c.lessonId}|${c.day}|${c.period}`));

  if (slot.kind === "move") {
    APP.mutate("Move lesson", S => {
      let i = 0;
      for (const c of S.cards || []) {
        if (selfKeys.has(`${c.lessonId}|${c.day}|${c.period}`)) {
          c.day = slot.day;
          c.period = slot.period + i++;
        }
      }
    });
  } else if (slot.kind === "swap" && slot.swapCards?.length) {
    const swapKeys = new Set(slot.swapCards.map(c => `${c.lessonId}|${c.day}|${c.period}`));
    APP.mutate("Swap lessons", S => {
      let iA = 0, iB = 0;
      for (const c of S.cards || []) {
        const k = `${c.lessonId}|${c.day}|${c.period}`;
        if (selfKeys.has(k)) {
          c.day = slot.day;
          c.period = slot.period + iA++;
        } else if (swapKeys.has(k)) {
          c.day = origDay;
          c.period = origPeriod + iB++;
        }
      }
    });
  } else if (slot.kind === "displace" && slot.displaceCards?.length) {
    const dispKeys = new Set(slot.displaceCards.map(c => `${c.lessonId}|${c.day}|${c.period}`));
    APP.mutate("Move lesson (displace)", S => {
      let i = 0;
      S.cards = (S.cards || []).filter(c => !dispKeys.has(`${c.lessonId}|${c.day}|${c.period}`));
      for (const c of S.cards) {
        if (selfKeys.has(`${c.lessonId}|${c.day}|${c.period}`)) {
          c.day = slot.day;
          c.period = slot.period + i++;
        }
      }
    });
  } else {
    return false;
  }

  // Keep the moved card selected so the dock updates cleanly.
  const newCardId = `placed_${lesson.id}_${slot.day}_${slot.period}`;
  if (APP.editor) {
    APP.editor.selectedCardIds = [newCardId];
  }
  window.AutoSave?.save?.({ autoRestore: true });
  document.dispatchEvent(new CustomEvent("editor:place", { detail: { lessonId: lesson.id, day: slot.day, period: slot.period } }));
  window.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "cards", source: "where-can-go" } }));
  const root = document.getElementById("editor-root");
  if (root && window.Editor?.render) window.Editor.render(root);
  return { cardId: newCardId, day: slot.day, period: slot.period };
}
