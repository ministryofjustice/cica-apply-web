/* eslint-env browser */

'use strict';

jest.mock('nanoid', () => ({nanoid: () => 'test-token'}));

const createTemplateEngineService = require('../templateEngine');
const {getSectionHtml, getSectionHtmlWithErrors} = require('../questionnaire/form-helper');

createTemplateEngineService().init();

const explanation =
    '<p class="govuk-body">Where possible, we’ll use the email address linked to your One Login</p>';

function verifiedEmailOptions(email) {
    return {
        type: 'hidden',
        label: {classes: ''},
        inputWrapper: {classes: 'govuk-!-display-block govuk-body govuk-!-font-weight-bold'},
        formGroup: {
            beforeInput: {
                html: explanation
            },
            afterInput: {text: email}
        }
    };
}

function contactSection(role, verifiedEmail, signedIn = !!verifiedEmail) {
    const preference = `q-${role}-contact-preference`;
    const email = role === 'rep' ? 'q-rep-email-address' : `q-${role}-enter-your-email-address`;
    const phone =
        role === 'rep' ? 'q-rep-telephone-number' : `q-${role}-enter-your-telephone-number`;
    return {
        type: 'object',
        properties: {
            [preference]: {
                type: 'string',
                title: 'How would you like us to contact you?',
                oneOf: [
                    {title: 'Post preferred', const: 'P'},
                    {title: 'Email if possible', const: 'E'},
                    {title: 'Text if possible', const: 'T'}
                ]
            },
            [email]: {
                type: 'string',
                title: signedIn ? 'How we’ll contact you' : 'Email address',
                format: 'email',
                maxLength: 50
            },
            [phone]: {type: 'string', title: 'Mobile number'}
        },
        options: {
            transformOrder: [email, phone, preference],
            outputOrder: signedIn ? [email] : [preference],
            properties: {
                [preference]: {
                    options: {
                        conditionalComponentMap: [
                            ...(!signedIn ? [{itemValue: 'E', componentIds: [email]}] : []),
                            {itemValue: 'T', componentIds: [phone]}
                        ]
                    }
                },
                [email]: {
                    options: {
                        macroOptions: signedIn
                            ? {
                                  ...verifiedEmailOptions(verifiedEmail || ''),
                                  formGroup: {
                                      beforeInput: {
                                          html: verifiedEmail
                                              ? explanation
                                              : '<p>Your One Login email is not available. Try signing in again.</p>'
                                      },
                                      afterInput: {text: verifiedEmail || ''}
                                  }
                              }
                            : {classes: 'govuk-input--width-20'}
                    }
                },
                [phone]: {options: {macroOptions: {classes: 'govuk-input--width-20'}}}
            }
        }
    };
}

function render(email, role = 'applicant', selected = '', signedIn = !!email) {
    const sectionId = `p-${role}-contact-preference`;
    return getSectionHtml(
        {
            data: [{attributes: {sectionId}}],
            meta: {},
            included: [
                {type: 'sections', attributes: contactSection(role, email, signedIn)},
                {
                    type: 'answers',
                    id: sectionId,
                    attributes: selected ? {[`q-${role}-contact-preference`]: selected} : {}
                }
            ]
        },
        'csrf',
        'nonce',
        true,
        'external-id'
    );
}

describe('One Login contact preference', () => {
    it.each(['applicant', 'mainapplicant', 'rep'])(
        'shows the verified email without contact choices for %s',
        role => {
            document.documentElement.innerHTML = render('person@example.com', role);
            expect(document.querySelectorAll('input[type="radio"]')).toHaveLength(0);
            expect(document.body.textContent).toContain('person@example.com');
            expect(document.body.textContent).toContain(
                'Where possible, we’ll use the email address linked to your One Login'
            );
            expect(document.querySelector('.govuk-\\!-font-weight-bold')).not.toBeNull();
            expect(document.querySelector('h1').textContent.trim()).toBe('How we’ll contact you');
        }
    );

    it('keeps the existing email input when there is no verified address', () => {
        document.documentElement.innerHTML = render();
        expect(
            document.querySelector('input[name="q-applicant-enter-your-email-address"]').type
        ).toBe('email');
        expect(document.body.textContent).not.toContain('linked to your One Login account');
        const input = document.querySelector('input[name="q-applicant-enter-your-email-address"]');
        expect(input.closest('.govuk-radios__conditional--hidden')).not.toBeNull();
        expect(input.disabled).toBe(false);
    });

    it('shows a message instead of contact choices when the signed-in email is unavailable', () => {
        document.documentElement.innerHTML = render(undefined, 'applicant', '', true);
        expect(document.body.textContent).toContain('Your One Login email is not available');
        expect(document.querySelectorAll('input[type="radio"]')).toHaveLength(0);
        expect(document.querySelector('input[type="email"]')).toBeNull();
    });

    it.each([
        ['p-applicant-enter-your-email-address', 'q-applicant-enter-your-email-address'],
        ['p-mainapplicant-enter-your-email-address', 'q-mainapplicant-enter-your-email-address'],
        ['p-rep-email-address', 'q-rep-email-address']
    ])('shows a non-editable email on the standalone page %s', (sectionId, email) => {
        document.documentElement.innerHTML = getSectionHtml(
            {
                data: [{attributes: {sectionId}}],
                meta: {},
                included: [
                    {
                        type: 'sections',
                        attributes: {
                            type: 'object',
                            properties: {
                                [email]: {
                                    type: 'string',
                                    title: 'Your One Login email address',
                                    format: 'email'
                                }
                            },
                            options: {
                                properties: {
                                    [email]: {
                                        options: {
                                            macroOptions: verifiedEmailOptions('parent@example.com')
                                        }
                                    }
                                }
                            }
                        }
                    }
                ]
            },
            'csrf',
            'nonce',
            true,
            'external-id'
        );
        expect(document.body.textContent).toContain('parent@example.com');
        expect(document.querySelector(`input[name="${email}"]`).type).toBe('hidden');
        expect(document.querySelectorAll('h1')).toHaveLength(1);
        expect(document.querySelector('h1').textContent.trim()).toBe(
            'Your One Login email address'
        );
        expect(document.querySelector('h1').closest('.govuk-visually-hidden')).toBeNull();
    });

    it('escapes the verified address and does not interpret it as template code', () => {
        document.documentElement.innerHTML = render('{{7*7}}<test>@example.com');
        expect(document.body.textContent).toContain('{{7*7}}<test>@example.com');
        expect(document.body.textContent).not.toContain('49<test>@example.com');
        expect(document.querySelector('test')).toBeNull();
    });

    it('keeps the verified email presentation on a validation error', () => {
        const sectionId = 'p-applicant-contact-preference';
        const html = getSectionHtmlWithErrors(
            {
                meta: {schema: contactSection('applicant', 'person@example.com'), answers: {}},
                errors: []
            },
            sectionId,
            'csrf',
            'nonce',
            true,
            'external-id'
        );
        document.documentElement.innerHTML = html;
        expect(document.body.textContent).toContain('person@example.com');
        expect(document.querySelectorAll('input[type="radio"]')).toHaveLength(0);
        expect(
            document.querySelector('input[name="q-applicant-enter-your-email-address"]').type
        ).toBe('hidden');
    });
});
