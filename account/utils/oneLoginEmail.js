'use strict';

function emailServiceError(message) {
    const error = new Error(message);
    error.name = 'OneLoginEmailError';
    error.statusCode = 500;
    return error;
}

function getContactPreferenceReview(response) {
    const section = response?.body?.meta?.contactPreferenceReview;
    if (
        section !== undefined &&
        ![
            'p-applicant-contact-preference',
            'p-mainapplicant-contact-preference',
            'p-rep-contact-preference'
        ].includes(section)
    ) {
        throw emailServiceError('Invalid contact preference review section');
    }
    return section;
}

async function getApplicationEmailMetadata(questionnaireService, questionnaireId) {
    let response;
    try {
        response = await questionnaireService.getQuestionnaireMetadata(questionnaireId);
    } catch {
        throw emailServiceError('Unable to retrieve application email metadata');
    }
    const metadata = response?.body?.data?.[0]?.attributes;
    if (response?.statusCode !== 200 || !metadata) {
        throw emailServiceError('Unable to retrieve application email metadata');
    }
    return metadata;
}

function reauthenticationRequired() {
    const error = new Error('Sign in again to retrieve your verified One Login email');
    error.name = 'OneLoginEmailReauthenticationRequired';
    error.statusCode = 401;
    return error;
}

async function getVerifiedEmail(oidc, session) {
    if (oidc.accessToken?.isExpired()) {
        const captured = session?.oneLoginUserInfo;
        if (captured && captured.subject === oidc.user.sub) {
            return captured.email || undefined;
        }
        throw reauthenticationRequired();
    }

    let userInfo;
    try {
        userInfo = await oidc.fetchUserInfo();
    } catch (error) {
        if (
            error.error === 'invalid_token' ||
            error.statusCode === 401 ||
            error.response?.statusCode === 401
        ) {
            throw reauthenticationRequired();
        }
        const wrappedError = emailServiceError('Unable to retrieve One Login user information');
        wrappedError.error = error.error;
        throw wrappedError;
    }
    let email;
    if (
        userInfo?.email_verified === true &&
        typeof userInfo.email === 'string' &&
        userInfo.email.trim()
    ) {
        email = userInfo.email;
    }
    if (session && oidc.user?.sub) {
        Object.assign(session, {
            oneLoginUserInfo: {subject: oidc.user.sub, email: email || null}
        });
    }
    return email;
}

async function buildOwnerAnswers(oidc, session, metadata) {
    const owner = {
        'owner-id': oidc.user.sub,
        'is-authenticated': true
    };
    if (metadata['one-login-email-eligible']) {
        const email = await getVerifiedEmail(oidc, session);
        if (email) {
            owner['one-login-verified-email'] = email;
        }
    }
    return owner;
}

async function updateApplicationEmail(oidc, questionnaireService, questionnaireId, session) {
    const metadata = await getApplicationEmailMetadata(questionnaireService, questionnaireId);
    if (!metadata['one-login-email-eligible']) {
        return undefined;
    }
    const owner = await buildOwnerAnswers(oidc, session, metadata);
    if ((metadata['one-login-verified-email'] || undefined) === owner['one-login-verified-email']) {
        return undefined;
    }
    let response;
    try {
        response = await questionnaireService.postSection(questionnaireId, 'owner', owner);
    } catch {
        throw emailServiceError('Unable to update application One Login email');
    }
    if (response?.statusCode !== 201) {
        throw emailServiceError('Unable to update application One Login email');
    }
    return getContactPreferenceReview(response);
}

module.exports = {
    emailServiceError,
    getApplicationEmailMetadata,
    getVerifiedEmail,
    getContactPreferenceReview,
    buildOwnerAnswers,
    updateApplicationEmail
};
