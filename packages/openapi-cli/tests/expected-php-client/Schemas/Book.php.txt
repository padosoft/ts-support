<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\ListOf;
use Padosoft\OpenApi\Data\MapOf;
use Padosoft\OpenApi\Data\Wire;

final readonly class Book implements Data
{
    /**
     * @param  list<Author>  $authors
     * @param  list<string>  $tags
     * @param  array<string, string>  $labels
     */
    public function __construct(
        public string $id,
        public string $title,
        public ?string $subtitle,
        public string $isbn,
        #[ListOf(Author::class)]
        public array $authors,
        #[ListOf('string')]
        public array $tags,
        public BookStatus $status,
        #[Wire('published_on')]
        public ?string $publishedOn,
        #[MapOf('string')]
        public array $labels,
        public int $revision,
    ) {}
}
