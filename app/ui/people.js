import { peopleSearchUrl } from './people-urls.js';

export function initPeople() {
  const status = document.getElementById('people-status');
  for (const form of document.querySelectorAll('[data-people]')) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      status.textContent = '';
      try {
        const url = peopleSearchUrl(form.dataset.people, Object.fromEntries(new FormData(form)));
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch (error) {
        status.textContent = error.message;
      }
    });
  }
}
