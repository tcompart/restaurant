import {Link, ResponseBody} from "./response";

describe('response body', () => {
    test('creates a response body', () => {
        const givenLinks = [new Link("urn:addReservation", "http://localhost:3000/reservations")];
        const responseBody = new ResponseBody(givenLinks);
        expect(responseBody.links).toBe(givenLinks);
        expect(givenLinks[0].rel).toBe("urn:addReservation");
        expect(givenLinks[0].href).toBe("http://localhost:3000/reservations");
    });
});