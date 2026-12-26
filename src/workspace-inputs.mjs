import { formatDateInput } from './date-time-input.mjs'
import { escapeHtml as escape } from './workspace-layout.mjs'
import { icon } from './workspace-ui.mjs'

export function workspacePicker({name,label,kind,value='',next='',required=true}) {
  const date=kind==='date',id=`picker-${name}`
  const hint=date?'DD/MM/YYYY':'HH:MM'
  return `<div class="workspace-picker" data-picker="${kind}" data-next="${next}">
    <label for="${id}">${label}</label><div class="workspace-picker-input"><input id="${id}" name="${name}" type="text" dir="ltr" inputmode="text" autocomplete="off" placeholder="${hint}" value="${escape(date?formatDateInput(value):value)}" maxlength="${date?10:5}"${required?' required':''}>
    <button type="button" data-picker-open hidden aria-expanded="false" aria-controls="${id}-panel" aria-label="${label} · בחירה">${icon(date?'calendar':'clock')}</button></div>
    <div class="workspace-picker-panel" id="${id}-panel" data-picker-panel hidden></div></div>`
}
