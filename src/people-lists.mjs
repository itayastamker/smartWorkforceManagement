// Long lists of people. The server sends one page at a time, and lists for choosing a person are searched by name.
import { escapeHtml as esc } from './workspace-layout.mjs'

export const pageSize=20
// Lists longer than this can be searched by name, also when they fit on one page.
export const searchFrom=10

export const matchesName=(person,text)=>{
  const name=`${person.first_name} ${person.last_name}`.toLocaleLowerCase('he-IL')
  return text.trim().toLocaleLowerCase('he-IL').split(/\s+/).every(part=>name.includes(part))
}

export function pageOf(items,requested){
  const pages=Math.max(1,Math.ceil(items.length/pageSize))
  const page=Math.min(pages,Math.max(1,Math.trunc(Number(requested))||1))
  const from=(page-1)*pageSize
  return {items:items.slice(from,from+pageSize),page,pages,from,total:items.length}
}

const count=new Intl.NumberFormat('he-IL')

export function renderCount({items,from,total},noun='אנשים'){
  if(!total)return '<p class="list-count" role="status">לא נמצאו אנשים</p>'
  if(total===1)return '<p class="list-count" role="status">אדם אחד</p>'
  return `<p class="list-count" role="status">${items.length===total?`${count.format(total)} ${noun}`:`<bdi dir="ltr">${count.format(from+1)}–${count.format(from+items.length)}</bdi> מתוך ${count.format(total)} ${noun}`}</p>`
}

// href gives the address of a page and is already escaped.
export function renderPager({page,pages},href){
  if(pages<2)return ''
  const step=(to,label,side)=>to<1||to>pages?`<span class="view-step ${side}" aria-hidden="true"></span>`:
    `<a class="view-step ${side}" data-step="${side}" href="${href(to)}" aria-label="${label}" title="${label}"></a>`
  return `<nav class="list-pager" aria-label="עמודים ברשימה">${step(page-1,'העמוד הקודם','prev')}<span>עמוד ${count.format(page)} מתוך ${count.format(pages)}</span>${step(page+1,'העמוד הבא','next')}</nav>`
}

// A short list stays an ordinary select. A long one becomes a field that searches by name and asks the server for matches.
export function personField({label,name,options,kind,team='',event='',required=false}){
  if(options.length<=pageSize)return `<label>${label}<select name="${name}"${required?' required':''}>${options.map(item=>
    `<option value="${esc(item.id)}"${item.selected?' selected':''}>${esc(item.name)}</option>`).join('')}</select></label>`
  const chosen=options.find(item=>item.selected)||{id:'',name:''}
  return `<div class="person-picker" data-person-picker="${kind}" data-team="${esc(team)}" data-event="${esc(event)}">
    <label>${label}<input type="search" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off" maxlength="100" placeholder="חיפוש לפי שם" value="${esc(chosen.name)}"></label>
    <input type="hidden" name="${name}" value="${esc(chosen.id)}"><ul role="listbox" aria-label="${label}" hidden></ul></div>`
}

// A search box that offers people under it while someone types. Choosing one opens that person.
export const searchBox=({label,name,value='',kind,team='',placeholder='לפי שם'})=>`<div class="person-picker is-search" data-person-picker="${kind}" data-team="${esc(team)}" data-event="">
    <label>${label}<input type="search" name="${name}" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off" maxlength="100" value="${esc(value)}" placeholder="${placeholder}"></label><ul role="listbox" aria-label="${label}" hidden></ul></div>`

// Names that start with the text come first. The last row says how many more there are.
const offered=8
export function offerRows(rows,text){
  const start=text.trim().toLocaleLowerCase('he-IL'),first=row=>row.name.toLocaleLowerCase('he-IL').startsWith(start)?0:1
  const found=rows.filter(row=>matchesName({first_name:row.name,last_name:''},text)).sort((a,b)=>first(a)-first(b)),more=found.length-offered
  return [...found.slice(0,offered),...more>0?[{more:true,name:more===1?'ועוד תוצאה אחת. אפשר להמשיך להקליד.':`ועוד ${count.format(more)} תוצאות. אפשר להמשיך להקליד.`}]:[]]
}

export const findOptions=(options,text)=>options.filter(item=>matchesName({first_name:item.name,last_name:''},text)).slice(0,pageSize).map(({id,name})=>({id,name}))

// Names of teams often end with a number, and team 2 comes before team 10.
export const teamOrder=new Intl.Collator('he',{numeric:true}).compare
