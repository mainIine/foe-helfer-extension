/*
 * **************************************************************************************
 * Copyright (C) 2026 FoE-Helper team - All Rights Reserved
 * You may use, distribute and modify this code under the
 * terms of the AGPL license.
 *
 * See file LICENSE.md or go to
 * https://github.com/mainIine/foe-helfer-extension/blob/master/LICENSE.md
 * for full license details.
 *
 * **************************************************************************************
 */

/**
 * Runs on foe-helper.com/sync/, where the storage service sends the player after the login of the device
 * sync: hands the code to background.js and tells the page how it went. Without this script
 * (no permission for the site) the page shows the code to type it into the sync box.
 */
(async () => {
	const params = new URLSearchParams(location.search || location.hash.slice(1)),
		// Apple sends a key instead of a code, its "+" may arrive as a space, and it returns no state
		key = params.get('ckWebAuthToken')?.replace(/ /g, '+'),
		code = key || params.get('code'),
		state = key ? 'icloud' : params.get('state');

	if (!code || !state) return;

	const report = state => { document.documentElement.dataset.foeHelperSync = state; };
	let ok = false;

	// the page waits for the result instead of showing the code
	report('working');

	try {
		// Safari and Firefox have "browser", Chrome only "chrome"
		const runtime = (typeof browser !== 'undefined' ? browser : chrome).runtime,
			answer = await runtime.sendMessage({ type: 'sync', action: 'code', code, state });

		ok = answer?.ok === true && answer.data === true;
	}
	catch (e) {
		console.error('FoE Helper: sync login failed', e);
	}

	report(ok ? 'done' : 'failed');
})();
