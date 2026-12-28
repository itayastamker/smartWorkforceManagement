// The parts of the sign-in page.
import { demoAccounts } from '../demo-accounts.mjs'

// Shown on the sign-in page of the demo only.
export const demoSignIn=()=>`<section class="demo-accounts" aria-labelledby="demo-title"><h2 id="demo-title">כניסה מהירה להדגמה</h2>${demoAccounts.map(item=>
  `<form method="post" action="/login"><input type="hidden" name="identifier" value="${item.email}"><input type="hidden" name="password" value="${item.password}">
    <button><strong>${item.role} · <bdi lang="en">${item.english}</bdi></strong><small>${item.sees}</small></button></form>`).join('')}</section>`

// Decorative week for the sign-in page. Each digit is a team colour, 0 is free and x is an absence.
export const authBoard=`<div class="auth-board" aria-hidden="true">${['12304','1x304','02341','4230x'].flatMap(row=>[...row])
  .map(cell=>`<i class="${cell==='0'?'free':cell==='x'?'away':'tone-'+cell}"></i>`).join('')}</div>`
