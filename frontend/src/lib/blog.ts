/** 저장된 블로그 주소(https://blog.naver.com/아이디)에서 아이디만 */
export const blogIdOf = (url: string) => url.replace(/^https?:\/\/(m\.)?blog\.naver\.com\//, '').replace(/\/$/, '');
