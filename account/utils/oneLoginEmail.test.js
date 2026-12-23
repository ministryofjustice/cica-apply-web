'use strict';

const {
    getApplicationEmailMetadata,
    getVerifiedEmail,
    updateApplicationEmail
} = require('./oneLoginEmail');

describe('One Login email', () => {
    it('reuses verified userinfo after the access token expires within the same session', async () => {
        const session = {};
        const oidc = {
            user: {sub: 'owner'},
            accessToken: {isExpired: jest.fn().mockReturnValue(false)},
            fetchUserInfo: jest.fn().mockResolvedValue({
                email: 'person@example.com',
                email_verified: true
            })
        };
        await expect(getVerifiedEmail(oidc, session)).resolves.toBe('person@example.com');
        oidc.accessToken.isExpired.mockReturnValue(true);
        await expect(getVerifiedEmail(oidc, session)).resolves.toBe('person@example.com');
        expect(oidc.fetchUserInfo).toHaveBeenCalledTimes(1);
        oidc.user.sub = 'another-owner';
        await expect(getVerifiedEmail(oidc, session)).rejects.toMatchObject({
            name: 'OneLoginEmailReauthenticationRequired'
        });
    });

    it('does not turn a captured unverified email into a verified email after expiry', async () => {
        const session = {};
        const oidc = {
            user: {sub: 'owner'},
            accessToken: {isExpired: jest.fn().mockReturnValue(false)},
            fetchUserInfo: jest.fn().mockResolvedValue({
                email: 'person@example.com',
                email_verified: false
            })
        };
        await expect(getVerifiedEmail(oidc, session)).resolves.toBeUndefined();
        oidc.accessToken.isExpired.mockReturnValue(true);
        await expect(getVerifiedEmail(oidc, session)).resolves.toBeUndefined();
        expect(oidc.fetchUserInfo).toHaveBeenCalledTimes(1);
    });

    it('requests sign-in for an expired token without captured userinfo', async () => {
        const oidc = {
            user: {sub: 'owner'},
            accessToken: {isExpired: () => true},
            fetchUserInfo: jest.fn()
        };
        await expect(getVerifiedEmail(oidc, {})).rejects.toMatchObject({
            name: 'OneLoginEmailReauthenticationRequired',
            statusCode: 401
        });
        expect(oidc.fetchUserInfo).not.toHaveBeenCalled();
    });

    it('distinguishes rejected credentials from provider outages', async () => {
        const oidc = {
            fetchUserInfo: jest.fn().mockRejectedValue({error: 'invalid_token'})
        };
        await expect(getVerifiedEmail(oidc)).rejects.toMatchObject({
            name: 'OneLoginEmailReauthenticationRequired'
        });
        oidc.fetchUserInfo.mockRejectedValue(new Error('Connection failed'));
        await expect(getVerifiedEmail(oidc)).rejects.toMatchObject({
            name: 'OneLoginEmailError',
            statusCode: 500
        });
    });

    it('preserves the provider rate-limit code for the recovery page', async () => {
        const oidc = {
            fetchUserInfo: jest.fn().mockRejectedValue({error: 'temporarily_unavailable'})
        };
        await expect(getVerifiedEmail(oidc)).rejects.toMatchObject({
            name: 'OneLoginEmailError',
            error: 'temporarily_unavailable'
        });
    });

    it('uses only an explicitly verified email from userinfo', async () => {
        const oidc = {fetchUserInfo: jest.fn().mockResolvedValue({email: 'person@example.com'})};
        await expect(getVerifiedEmail(oidc)).resolves.toBeUndefined();
        oidc.fetchUserInfo.mockResolvedValue({email: 'person@example.com', email_verified: true});
        await expect(getVerifiedEmail(oidc)).resolves.toBe('person@example.com');
        oidc.fetchUserInfo.mockResolvedValue({email: 'person@example.com', email_verified: 'true'});
        await expect(getVerifiedEmail(oidc)).resolves.toBeUndefined();
    });

    it('updates eligible applications and leaves older applications alone', async () => {
        const oidc = {
            user: {sub: 'owner'},
            fetchUserInfo: jest.fn().mockResolvedValue({
                email: 'new@example.com',
                email_verified: true
            })
        };
        const service = {
            getQuestionnaireMetadata: jest
                .fn()
                .mockResolvedValueOnce({
                    statusCode: 200,
                    body: {data: [{attributes: {'one-login-email-eligible': true}}]}
                })
                .mockResolvedValueOnce({statusCode: 200, body: {data: [{attributes: {}}]}}),
            postSection: jest.fn().mockResolvedValue({statusCode: 201})
        };
        await updateApplicationEmail(oidc, service, 'new');
        expect(service.postSection).toHaveBeenCalledWith('new', 'owner', {
            'owner-id': 'owner',
            'is-authenticated': true,
            'one-login-verified-email': 'new@example.com'
        });
        await updateApplicationEmail(oidc, service, 'old');
        expect(service.postSection).toHaveBeenCalledTimes(1);
        expect(oidc.fetchUserInfo).toHaveBeenCalledTimes(1);
    });

    it('fails explicitly when metadata or owner updates fail', async () => {
        await expect(
            getApplicationEmailMetadata(
                {getQuestionnaireMetadata: jest.fn().mockResolvedValue({statusCode: 500})},
                'id'
            )
        ).rejects.toThrow('Unable to retrieve application email metadata');
        await expect(
            updateApplicationEmail(
                {
                    user: {sub: 'owner'},
                    fetchUserInfo: jest
                        .fn()
                        .mockResolvedValue({email: 'person@example.com', email_verified: true})
                },
                {
                    getQuestionnaireMetadata: jest.fn().mockResolvedValue({
                        statusCode: 200,
                        body: {data: [{attributes: {'one-login-email-eligible': true}}]}
                    }),
                    postSection: jest.fn().mockResolvedValue({statusCode: 500})
                },
                'id'
            )
        ).rejects.toThrow('Unable to update application One Login email');
    });

    it('does not rewrite an application when its verified email is unchanged', async () => {
        const service = {
            getQuestionnaireMetadata: jest.fn().mockResolvedValue({
                statusCode: 200,
                body: {
                    data: [
                        {
                            attributes: {
                                'one-login-email-eligible': true,
                                'one-login-verified-email': 'person@example.com'
                            }
                        }
                    ]
                }
            }),
            postSection: jest.fn()
        };
        await updateApplicationEmail(
            {
                user: {sub: 'owner'},
                fetchUserInfo: jest
                    .fn()
                    .mockResolvedValue({email: 'person@example.com', email_verified: true})
            },
            service,
            'id'
        );
        expect(service.postSection).not.toHaveBeenCalled();
    });
});
