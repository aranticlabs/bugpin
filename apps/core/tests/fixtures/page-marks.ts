import type {
  PageMark,
  PageMarkElement,
  PageMarkPage,
  PageMarkRect,
  SubmittedPageMarkGroup,
} from '@shared/types';

const rect: PageMarkRect = { x: 0, y: 0, width: 0.25, height: 0.3 };
const element: PageMarkElement = {
  selector: '#checkout',
  shadowHostSelectors: ['#shop'],
  tag: 'button',
  text: 'Checkout',
  testAttribute: { name: 'data-test', value: 'checkout' },
};
const page: PageMarkPage = {
  url: 'https://shop.example.com/checkout',
  scrollX: 0,
  scrollY: 100,
  viewportWidth: 1024,
  viewportHeight: 768,
  devicePixelRatio: 2,
};

export function pageMarkGroup(
  filename = 'capture.png'
): SubmittedPageMarkGroup & { page: PageMarkPage } {
  const mark: PageMark = {
    number: 1,
    rect: { ...rect },
    note: 'Button overlaps price',
    element: structuredClone(element),
  };
  return { filename, page: { ...page }, marks: [mark] };
}
