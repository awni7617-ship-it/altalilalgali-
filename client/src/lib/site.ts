// Website or personal studio? Set once, from the sign-in status, before anything else is shown.

let site = false;
let contactLine = '';

export function setSite(on: boolean, contact = '') {
  site = on;
  contactLine = contact;
}
/** True on the public website, where Claude runs on each person's own computer. */
export const isSite = () => site;
/** How to reach whoever runs this website (an email or a link), '' when they haven't said. */
export const siteContact = () => contactLine;
