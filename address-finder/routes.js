'use strict';

const express = require('express');

const addressFinder = require('./address-finder-service')();

const router = express.Router();

router.route('/postcode').get(async (req, res) => {
    try {
        const response = await addressFinder.lookupPostcode(req.query.postcode);
        if (response.statusCode !== 200) {
            res.err = new Error(
                `Address lookup failed with upstream status ${response.statusCode}`
            );
            return res.status(502).json({error: 'Address lookup unavailable'});
        }
        return res.status(200).json(response.body);
    } catch (err) {
        if (err.name === 'InvalidPostcode') {
            return res.status(400).json({error: 'Invalid postcode'});
        }
        res.err = err;
        return res.status(502).json({error: 'Address lookup unavailable'});
    }
});

module.exports = router;
