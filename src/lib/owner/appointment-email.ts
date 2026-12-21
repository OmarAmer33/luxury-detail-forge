// What the customer gets from the appointments system when he confirms or
// moves a job. Seen on this account: both write the appointment as confirmed,
// and the appointments system emails the customer within seconds, whatever
// the app's own texts are set to. Nothing the app sends with the change stops
// it. So no screen may say that confirming or moving sends no message.

/** Under the text preview on Confirm and Move. `also` when a text goes too. */
export const appointmentEmailLine = (first: string, also: boolean): string =>
  `${first} ${also ? "also gets" : "still gets"} an email from the appointments system within seconds, saying the appointment is confirmed. That can't be switched off from here.`;

/** The end of the Confirm and Move buttons: what goes to the customer on the tap. */
export const tapSends = (first: string, texts: boolean): string =>
  texts ? `texts and emails ${first}` : `emails ${first}`;

/**
 * In the first-run screen. Seen on this account: the appointments system emails
 * a customer when a website request arrives and when a job is written as
 * confirmed (Confirm and Move). No email was seen with a reminder, so none is promised.
 */
export const WELCOME_EMAIL_LINE =
  "The appointments system also emails customers when they book and when you confirm or move a job.";
