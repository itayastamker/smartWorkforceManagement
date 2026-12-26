// Loaded in the head without type=module, so the saved theme applies before the first paint.
try{
  if(localStorage.getItem('workforce_theme')==='dark')document.documentElement.dataset.theme='dark'
}catch{ /* Storage can be blocked. The light theme is the default. */ }
document.addEventListener('DOMContentLoaded',()=>{
  const button=document.querySelector('[data-theme-toggle]')
  if(!button)return
  const root=document.documentElement
  const show=()=>{
    button.title=root.dataset.theme==='dark'?'מעבר למצב בהיר':'מעבר למצב כהה'
    button.setAttribute('aria-label',button.title)
  }
  button.hidden=false
  button.onclick=()=>{
    const dark=root.dataset.theme!=='dark'
    if(dark)root.dataset.theme='dark'
    else delete root.dataset.theme
    try{localStorage.setItem('workforce_theme',dark?'dark':'light')}catch{ /* Applies to this page only. */ }
    show()
  }
  show()
})
