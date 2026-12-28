// Names and times the way people read them, as plain text.
export const fullName=person=>person.first_name+' '+person.last_name
// Some teams register the team as everyone's last name. Repeating it in every shift only hides the other names.
export const nameInTeam=(person,team=person.team_name)=>person.last_name===team&&person.first_name?person.first_name:fullName(person)

// Names of teams often end with a number, and team 2 comes before team 10.
export const teamOrder=new Intl.Collator('he',{numeric:true}).compare

// A return at midnight is stored as T24:00 and read as 00:00 of the next day.
export function clockStamp(stamp) {
  if(!stamp.endsWith('T24:00'))return stamp
  return new Date(Date.parse(stamp+'Z')).toISOString().slice(0,16)
}
