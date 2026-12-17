import {expect} from "chai";
import {clockOf, TIME_FORMATS, timeFormatOf} from "../../client/js/helpers/timeFormat";

describe("Time format (helpers/timeFormat.ts)", function () {
	it("writes the two stored switches, and reads back the format they make", function () {
		expect(TIME_FORMATS.map(clockOf)).to.deep.equal([
			{use12hClock: false, showSeconds: false},
			{use12hClock: true, showSeconds: false},
			{use12hClock: false, showSeconds: true},
			{use12hClock: true, showSeconds: true},
		]);

		for (const format of TIME_FORMATS) {
			const {use12hClock, showSeconds} = clockOf(format);
			expect(timeFormatOf(use12hClock, showSeconds)).to.equal(format);
		}
	});
});
