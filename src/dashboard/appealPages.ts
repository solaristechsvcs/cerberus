export function appealPage(style: string, header: string, guildId: string | null, signedIn: boolean) {
  const title = guildId ? "Ban appeal" : header ? "Ban appeal settings" : "Ban appeals";
  const form = guildId ? '<div id="appeal-instructions" style="white-space:pre-wrap"></div><form id="appeal-form" hidden><div id="appeal-questions"></div><button>Submit appeal</button></form>'
    : header ? '<label>Server <select id="appeal-guild"></select></label><form id="appeal-form" hidden><p><label><input type="checkbox" name="enabled"> Accept ban appeals</label></p><p><label>Private review channel <select name="destination"></select></label></p><p><label>Instructions (optional)<br><textarea name="instructions" rows="4" maxlength="1600"></textarea></label></p><p><label>Questions (one per line, up to five)<br><textarea name="questions" rows="5" required></textarea></label></p><button>Save settings</button></form><p><a id="appeal-link" hidden>Open shareable appeal form</a></p>'
    : '<p>Open the appeal link shared by the server’s moderators. Contact the moderators for the link if you don’t have it.</p>';
  const content = guildId && !signedIn
    ? `<p>Sign in with the Discord account that was banned.</p><a href="/login?provider=discord&amp;appeal=${guildId}">Continue with Discord</a>`
    : form;
  const script = (guildId && signedIn) || header ? `<script>
const form = document.getElementById('appeal-form');
const feedback = document.getElementById('appeal-feedback');
const button = form.querySelector('button');
const guildId = ${JSON.stringify(guildId)};
async function logout() {
  const result = await fetch('/logout', {method:'POST'});
  if (result.ok) location.assign('/');
}
async function request(path, method='GET', data) {
  const response = await fetch(path, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(data) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
}
function showError(error) { feedback.textContent = error.message; }
if (guildId) {
  const path = '/api/appeals/' + guildId;
  request(path).then(data => {
    document.querySelector('h1').textContent = 'Ban appeal · ' + data.server;
    document.getElementById('appeal-instructions').textContent = data.instructions;
    const container = document.getElementById('appeal-questions');
    for (const question of data.questions) {
      const label = document.createElement('label');
      label.textContent = question;
      const field = document.createElement('textarea');
      field.name = 'answer'; field.rows = 4; field.maxLength = 500; field.required = true;
      label.append(document.createElement('br'), field);
      const paragraph = document.createElement('p');
      paragraph.append(label); container.append(paragraph);
    }
    form.hidden = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      feedback.textContent = 'Submitting appeal…';
      try {
        await request(path, 'POST', { questions: data.questions, answers: new FormData(form).getAll('answer') });
        form.hidden = true;
        feedback.textContent = 'Your appeal was sent to the server moderators.';
      } catch (error) { showError(error); button.disabled = false; }
    });
  }).catch(showError);
} else {
  const servers = document.getElementById('appeal-guild');
  const link = document.getElementById('appeal-link');
  const path = id => '/api/guild/' + id + '/appeal-settings';
  let loadCount = 0;
  async function loadSettings() {
    const count = ++loadCount;
    const id = servers.value;
    form.hidden = true; link.hidden = true;
    feedback.textContent = 'Loading settings…';
    try {
      const data = await request(path(id));
      if (count !== loadCount) return;
      form.elements.enabled.checked = data.enabled;
      form.elements.destination.replaceChildren(new Option('Select a channel', ''));
      for (const channel of data.channels) form.elements.destination.add(new Option('#' + channel.name, channel.id));
      if (data.channelId && !data.channels.some(channel => channel.id === data.channelId)) {
        form.elements.destination.add(new Option('Previously selected channel is unavailable', data.channelId));
      }
      form.elements.destination.value = data.channelId;
      form.elements.instructions.value = data.instructions;
      form.elements.questions.value = data.questions.join('\\n');
      link.href = '/appeals/' + id;
      link.hidden = !data.enabled;
      form.hidden = false;
      feedback.textContent = '';
    } catch (error) { if (count === loadCount) showError(error); }
  }
  servers.addEventListener('change', loadSettings);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    const id = servers.value;
    const enabled = form.elements.enabled.checked;
    button.disabled = true; servers.disabled = true;
    feedback.textContent = 'Saving…';
    try {
      await request(path(id), 'PUT', {
        enabled, channelId: form.elements.destination.value, instructions: form.elements.instructions.value,
        questions: form.elements.questions.value.split('\\n').map(value => value.trim()).filter(Boolean)
      });
      link.hidden = !enabled;
      feedback.textContent = 'Settings saved.';
    } catch (error) { showError(error); }
    finally { button.disabled = false; servers.disabled = false; }
  });
  request('/api/guilds').then(data => {
    for (const server of data.guilds) servers.add(new Option(server.name, server.id));
    const previous = localStorage.getItem('cerberus_selected_guild');
    if (data.guilds.some(server => server.id === previous)) servers.value = previous;
    if (servers.length) return loadSettings();
    feedback.textContent = 'No servers available to manage.';
  }).catch(showError);
}
</script>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Cerberus</title>${style}<style>[hidden]{display:none!important}#appeal-form textarea{width:100%;max-width:42rem;box-sizing:border-box}</style></head><body>${header}<main class="wrap"><h1>${title}</h1>${content}<p id="appeal-feedback" role="status"></p></main>${script}</body></html>`;
}
