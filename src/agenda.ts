// Panneau agenda (FullCalendar). Les données viennent du serveur ; seul l'agent les modifie.
import { Calendar } from "@fullcalendar/core";
import frLocale from "@fullcalendar/core/locales/fr";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import listPlugin from "@fullcalendar/list";
import type { CalendarEvent } from "../shared/types";

let calendar: Calendar;

export function initAgenda(el: HTMLElement): void {
  calendar = new Calendar(el, {
    plugins: [dayGridPlugin, timeGridPlugin, listPlugin],
    locale: frLocale,
    initialView: "dayGridMonth",
    height: "100%",
    // Titre seul sur la première ligne, navigation et vues en dessous (voir style.css).
    headerToolbar: { left: "title", center: "prev,today,next", right: "dayGridMonth,timeGridWeek,listMonth" },
    buttonText: { today: "Aujourd'hui", month: "Mois", week: "Semaine", list: "Liste" },
    // En vue mois : pastilles pleines avec le titre plutôt que des points tronqués.
    eventDisplay: "block",
    views: { dayGridMonth: { displayEventTime: false } },
    dayMaxEvents: 2,
    events: async (info: { startStr: string; endStr: string }) => {
      const params = new URLSearchParams({ from: info.startStr.slice(0, 10), to: info.endStr.slice(0, 10) });
      const res = await fetch(`/api/events?${params}`);
      const events = (await res.json()) as CalendarEvent[];
      return events.map((e) => ({
        id: e.id,
        title: e.title,
        start: e.start,
        end: e.end,
        allDay: e.allDay,
        extendedProps: { location: e.location, description: e.description },
      }));
    },
    eventDidMount: ({ event, el }) => {
      const details = [event.extendedProps.location, event.extendedProps.description].filter(Boolean);
      if (details.length) el.title = `${event.title}\n${details.join("\n")}`;
    },
  });
  calendar.render();
  // La largeur du panneau change quand la carte s'ouvre ou se ferme à côté.
  new ResizeObserver(() => calendar.updateSize()).observe(el);
}

/** À appeler quand le panneau devient visible : FullCalendar recalcule ses dimensions. */
export function resizeAgenda(): void {
  calendar.updateSize();
}

/** Recharge les événements et, si demandé, affiche la date concernée. */
export function refreshAgenda(focusDate?: string): void {
  if (focusDate) calendar.gotoDate(focusDate.slice(0, 10));
  calendar.refetchEvents();
}
