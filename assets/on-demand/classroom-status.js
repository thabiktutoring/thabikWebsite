export function classroomMessage(state){
 const messages={reserved:'Classroom preparation is pending.',committed:'Classroom prepared; access is not enabled.',quarantined:'Classroom requires staff review.'};
 return (Object.hasOwn(messages,state)?messages[state]:'Classroom access is not enabled.')+' No session charges are being recorded.';
}
