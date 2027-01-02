// A link never carries the password (helpers/linkTarget.ts), so a scenario
// types it into the connect form the link opened, as a user would.

/** The link's connect form: the password typed in, remembered, autoconnect on. */
export async function fillConnectForm(page, password) {
	await page.fill('#connect input[name="saslPassword"]', password);

	for (const name of ["rememberPassword", "autoconnect"]) {
		if (
			!(await page.evaluate(
				`document.querySelector('#connect input[name="${name}"]')?.checked ?? true`
			))
		) {
			await page.click(`#connect input[name="${name}"]`);
		}
	}

	await page.click('#connect button[type="submit"]');
}
