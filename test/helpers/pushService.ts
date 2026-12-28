import {expect} from "chai";
import {pushServiceName} from "../../client/js/helpers/pushService";

describe("pushServiceName", function () {
	it("names the services the browsers use", function () {
		expect(pushServiceName("https://web.push.apple.com/QGuQ")).to.equal(
			"Apple (Safari, iPhone, iPad)"
		);
		expect(pushServiceName("https://fcm.googleapis.com/fcm/send/abc")).to.equal(
			"Google (Chrome, Android)"
		);
		expect(pushServiceName("https://updates.push.services.mozilla.com/wpush/v2/x")).to.equal(
			"Mozilla (Firefox)"
		);
		expect(pushServiceName("https://wns2-by3p.notify.windows.com/w/?token=x")).to.equal(
			"Microsoft (Edge)"
		);
	});

	it("says the host of any other, and does not take a look-alike for one we know", function () {
		expect(pushServiceName("https://ntfy.example/up1")).to.equal("ntfy.example");
		expect(pushServiceName("https://notpush.apple.com.example/x")).to.equal(
			"notpush.apple.com.example"
		);
		expect(pushServiceName("https://evilpush.apple.com/x")).to.equal("evilpush.apple.com");
	});

	it("is empty where the server left the endpoint out", function () {
		expect(pushServiceName(undefined)).to.equal("");
	});
});
