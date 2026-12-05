// Replace the original store's event campaign copy while keeping translation keys and mail behavior.
const copy = {
  preheader:['Thank you for joining us.','Gracias por acompañarnos.'],
  heading:['Thank you for attending','Gracias por asistir'],
  thanks:['Thank you for coming to %{event}.','Gracias por venir a %{event}.'],
  gathering:['We hope you enjoyed the event.','Esperamos que haya disfrutado del evento.'],
  mission_link_intro:['Your ticket supports','Su boleto apoya a'],
  mission_link_tail:['and its work.','y su trabajo.'],
  mission_fallback:['Thank you for supporting this event.','Gracias por apoyar este evento.'],
  support_heading:['Other ways to participate','Otras formas de participar'],
  support_body:['Here are the links provided by the event organizer.','Estos son los enlaces del organizador del evento.'],
  support_ways_intro:['Visit a project or learn about our work.','Visite un proyecto o conozca nuestro trabajo.'],
  support_ways_close:['Thank you for your support.','Gracias por su apoyo.'],
  one_time_detail:['Make a one-time contribution.','Haga una contribución única.'],
  monthly_detail:['Choose an ongoing contribution.','Elija una contribución periódica.'],
  newsletter_heading:['Read our updates','Lea las novedades'],
  newsletter_body:['Find more news from our team.','Encuentre las novedades de nuestro equipo.'],
  newsletter_cta:['Read the news','Leer las novedades'],
};

export function neutralFollowup(file, text) {
  if (file === '_data/i18n/en.yml' || file === '_data/i18n/es.yml') {
    const lang = file.endsWith('es.yml') ? 1 : 0;
    return text.replace(/(^  store_event_followup:\n)((?:    [^\n]*\n)+)/m, (_,header,block) =>
      header + block.replace(/^    (\w+):[^\n]*$/gm, (line,key) => copy[key] ? '    ' + key + ': ' + JSON.stringify(copy[key][lang]) : line));
  }
  if (file !== 'worker/src/email.js') return text;
  return text.replace(/('store_event_followup\.(\w+)',\s*)('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
    (match,prefix,key) => copy[key] ? prefix + JSON.stringify(copy[key][0]) : match);
}
