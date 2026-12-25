export function fixtureLocale(locale) {
  switch (locale) {
    case 'C':
      return " locale_provider libc locale 'C'"
    case 'en-US':
      return " locale_provider icu icu_locale 'en-US' locale 'C'"
    case 'sv-SE':
      return " locale_provider icu icu_locale 'sv-SE' locale 'C'"
    default:
      throw Error('Unsupported test locale')
  }
}
