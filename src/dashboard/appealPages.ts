export function appealPage(style: string, header: string, guildId: string | null, signedIn: boolean) {
  const title = guildId ? "Ban appeal" : header ? "Ban appeal settings" : "Ban appeals";
  const form = guildId ? '<div id="appeal-instructions" style="white-space:pre-wrap"></div><form id="appeal-form" hidden><div id="appeal-questions"></div><button>Submit appeal</button></form>'
    : header ? `<div class="appeal-admin"><div class="card appeal-settings"><label>Server<select id="appeal-guild" disabled></select></label>
<form id="appeal-form" hidden>
<section><h2>Delivery</h2><label class="appeal-toggle"><input type="checkbox" name="enabled"> Accept ban appeals</label>
<label>Review channel<select name="destination"></select></label>
<p class="muted">Appeals go to a private text or announcement channel where Cerberus can view the channel, send messages, and embed links. Other channels are listed with the reason they’re unavailable.</p></section>
<section><h2>Form</h2><label>Instructions <span class="muted">(optional)</span><textarea name="instructions" rows="4" maxlength="1600" placeholder="Tell applicants what to include"></textarea></label>
<h3>Questions</h3><p class="muted" id="appeal-question-help">Add up to five questions. Each can be 100 characters.</p>
<div id="appeal-question-editor"></div><button type="button" id="appeal-add-question" class="appeal-secondary">Add question</button></section>
<div class="appeal-save"><button type="submit">Save settings</button></div></form></div>
<aside class="card appeal-share"><h2>Public appeal form</h2><p id="appeal-link-help" class="muted">Enable appeals and save to get a link you can share with banned users.</p>
<div id="appeal-share-actions" hidden><a id="appeal-link" target="_blank" rel="noopener">Open form</a><button id="appeal-copy" type="button">Copy link</button></div></aside></div>`
    : '<p>Open the appeal link shared by the server’s moderators. Contact the moderators for the link if you don’t have it.</p>';
  const content = guildId && !signedIn
    ? `<p>Sign in with the Discord account that was banned.</p><a href="/login?provider=discord&amp;appeal=${guildId}">Continue with Discord</a>`
    : form;
  const script = (guildId && signedIn) || header ? `<script>
const form = document.getElementById('appeal-form');
const feedback = document.getElementById('appeal-feedback');
const button = form.querySelector('button[type="submit"]') || form.querySelector('button');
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
  const actions = document.getElementById('appeal-share-actions');
  const help = document.getElementById('appeal-link-help');
  function showShare(enabled) {
    actions.hidden = !enabled;
    help.textContent = enabled ? 'Share this link with people who need to appeal a ban.' : 'Enable appeals and save to get a link you can share with banned users.';
  }
  document.getElementById('appeal-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link.href);
      feedback.textContent = 'Appeal link copied.';
    } catch { feedback.textContent = 'Could not copy the link. Open the form to copy its address.'; }
  });
  const editor = document.getElementById('appeal-question-editor');
  const addQuestion = document.getElementById('appeal-add-question');
  function updateQuestionControls() {
    const rows = Array.from(editor.children);
    rows.forEach((row, index) => {
      row.querySelector('span').textContent = 'Question ' + (index + 1);
      const remove = row.querySelector('button');
      remove.disabled = rows.length === 1;
      remove.setAttribute('aria-label', 'Remove question ' + (index + 1));
    });
    addQuestion.disabled = rows.length >= 5;
  }
  function appendQuestion(value = '') {
    const row = document.createElement('div');
    row.className = 'appeal-question-row';
    const label = document.createElement('label');
    const caption = document.createElement('span');
    const input = document.createElement('input');
    input.name = 'questions'; input.value = value; input.maxLength = 100; input.required = true;
    input.setAttribute('aria-describedby', 'appeal-question-help');
    label.append(caption, input);
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'appeal-secondary'; remove.textContent = 'Remove';
    remove.addEventListener('click', () => {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      updateQuestionControls();
      next?.querySelector('input').focus();
    });
    row.append(label, remove);
    editor.append(row);
    updateQuestionControls();
    return input;
  }
  addQuestion.addEventListener('click', () => appendQuestion().focus());
  const path = id => '/api/guild/' + id + '/appeal-settings';
  let loadCount = 0;
  async function loadSettings() {
    const count = ++loadCount;
    const id = servers.value;
    form.hidden = true; showShare(false);
    feedback.textContent = 'Loading settings…';
    try {
      const data = await request(path(id));
      if (count !== loadCount) return;
      form.elements.enabled.checked = data.enabled;
      const destination = form.elements.destination;
      destination.replaceChildren(new Option('Choose a review channel', ''));
      const available = document.createElement('optgroup');
      available.label = 'Available for appeals';
      const unavailable = document.createElement('optgroup');
      unavailable.label = 'Other server channels';
      for (const channel of data.channels.sort((a, b) => a.name.localeCompare(b.name))) {
        const option = new Option('#' + channel.name + (channel.reason ? ' — ' + channel.reason : ''), channel.id);
        option.disabled = Boolean(channel.reason);
        (channel.reason ? unavailable : available).append(option);
      }
      if (data.channelId && !data.channels.some(channel => channel.id === data.channelId)) {
        const option = new Option('Previously selected channel is unavailable', data.channelId);
        option.disabled = true;
        unavailable.append(option);
      }
      for (const group of [available, unavailable]) if (group.children.length) destination.append(group);
      destination.value = data.channelId;
      form.elements.instructions.value = data.instructions;
      editor.replaceChildren();
      for (const question of data.questions.length ? data.questions : ['']) appendQuestion(question);
      link.href = '/appeals/' + id;
      showShare(data.enabled);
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
    if (enabled && (!form.elements.destination.value || form.elements.destination.selectedOptions[0]?.disabled)) {
      feedback.textContent = 'Choose an available review channel before enabling appeals.';
      form.elements.destination.focus();
      return;
    }
    button.disabled = true; servers.disabled = true;
    feedback.textContent = 'Saving…';
    try {
      await request(path(id), 'PUT', {
        enabled, channelId: form.elements.destination.value, instructions: form.elements.instructions.value,
        questions: new FormData(form).getAll('questions').map(value => value.trim()).filter(Boolean)
      });
      showShare(enabled);
      feedback.textContent = 'Settings saved.';
    } catch (error) { showError(error); }
    finally { button.disabled = false; servers.disabled = false; }
  });
  request('/api/guilds').then(data => {
    for (const server of data.guilds) servers.add(new Option(server.name, server.id));
    const previous = localStorage.getItem('cerberus_selected_guild');
    if (data.guilds.some(server => server.id === previous)) servers.value = previous;
    if (servers.length) { servers.disabled = false; return loadSettings(); }
    feedback.textContent = 'No servers available to manage.';
  }).catch(showError);
}
</script>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Cerberus</title>${style}<style>[hidden]{display:none!important}#appeal-form textarea{width:100%;max-width:42rem;box-sizing:border-box}
.appeal-admin{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:18px;align-items:start}.appeal-settings label{display:block;margin-block:10px}.appeal-settings select,.appeal-settings textarea{display:block;width:100%;max-width:100%;margin-top:6px}.appeal-settings textarea{resize:vertical}.appeal-settings section{margin-block:18px}.appeal-settings h2,.appeal-share h2{font-size:1.05rem}.appeal-toggle input{width:auto}.appeal-share a{color:#f0b4df;text-decoration:underline}.appeal-share button{margin-left:10px}@media(max-width:800px){.appeal-admin{grid-template-columns:minmax(0,1fr)}}
.appeal-workspace{max-width:1130px}.appeal-public{max-width:720px;margin-inline:auto}.appeal-heading{margin-block:8px 22px}.appeal-heading h1{margin-bottom:6px}.appeal-heading p{margin:0}.appeal-admin .card,.appeal-public-form{min-width:0;padding:clamp(16px,3vw,26px);border:1px solid #51354f;border-radius:14px;background:#211421}.appeal-settings section{border-top:1px solid #51354f;padding-top:18px}.appeal-workspace :is(input:not([type=checkbox]),select,textarea){box-sizing:border-box;width:100%;min-height:42px;color:#f7eef5;background:#160d17;border:1px solid #60425d;border-radius:8px;padding:9px 12px}.appeal-workspace textarea{display:block;margin-top:7px;resize:vertical}.appeal-workspace :focus-visible{outline:2px solid #e4a6d6;outline-offset:3px}.appeal-question-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:end;margin-bottom:10px}.appeal-question-row label{margin:0}.appeal-question-row input{display:block;margin-top:6px}.appeal-secondary{background:#392539;color:#f7eef5}.appeal-workspace button:disabled{opacity:.5}.appeal-save{padding-top:15px;border-top:1px solid #51354f}.appeal-public-form a{color:#f0b4df;text-decoration:underline}.appeal-public-form a[href^="/login"]{display:inline-block;padding:10px 14px;border:1px solid #895a83;border-radius:8px}.appeal-public-form p:first-child{margin-top:0}#appeal-feedback:empty{display:none}#appeal-feedback{padding:10px 14px;border-radius:8px;background:#352138;overflow-wrap:anywhere}
@media(max-width:460px){.appeal-question-row{grid-template-columns:minmax(0,1fr)}.appeal-question-row button{justify-self:start}.appeal-save button{width:100%}}
</style></head><body>${header}<main class="wrap appeal-workspace${header ? "" : " appeal-public"}"><header class="appeal-heading"><h1>${title}</h1>${header ? '<p class="muted">Configure what applicants are asked and where their appeals go.</p>' : ""}</header><p id="appeal-feedback" role="status" aria-live="polite"></p>${header ? content : `<section class="card appeal-public-form">${content}</section>`}</main>${script}</body></html>`;
}
